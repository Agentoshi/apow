// Settlement through the real @x402 facilitator and real viem, against a fake
// Base RPC. What users see: a payment that moved USDC must come back as paid,
// a payment that did not must come back as failed, and USDC is never sent twice.
import assert from "node:assert/strict";
import test from "node:test";
import { authorizationTypes } from "@x402/evm";
import { HttpRequestError, RpcRequestError, createPublicClient, createWalletClient, custom, keccak256, publicActions } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { base } from "viem/chains";
import { buildSettlementFacilitator } from "./index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0x00000000000000000000000000000000000000aa";
const RPC_URL = "https://rpc.example/secret-key";

type Plan = {
  // What each successive receipt lookup answers; the last entry repeats.
  receipt: Array<"ok" | "reverted" | "null" | "rpc-error">;
  // What the broadcast answers. The node took the transaction in every case but "ok" says so.
  send?: "ok" | "reply-lost" | "already-known" | "coded-error";
  // The RPC is down for contract-code lookups (used when checking a smart-wallet signature).
  codeLookupDown?: boolean;
};

function rpcError(code: number, message: string) {
  return new RpcRequestError({ url: RPC_URL, body: {}, error: { code, message } });
}

function fakeBaseRpc(plan: Plan) {
  const seen = { methods: [] as string[], broadcasts: 0, receiptLookups: 0 };
  let txHash: `0x${string}` | undefined;
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    seen.methods.push(method);
    switch (method) {
      case "eth_chainId": return "0x2105";
      case "eth_getTransactionCount": return "0x1";
      case "eth_getBlockByNumber": return { number: "0x10", baseFeePerGas: "0x3b9aca00", timestamp: "0x1", hash: `0x${"11".repeat(32)}`, transactions: [] };
      case "eth_maxPriorityFeePerGas": return "0x3b9aca00";
      case "eth_estimateGas": return "0x186a0";
      case "eth_getCode":
        if (plan.codeLookupDown) throw new HttpRequestError({ url: RPC_URL, status: 504, body: {} });
        return "0x";
      case "eth_sendRawTransaction": {
        seen.broadcasts++;
        txHash = keccak256((params as [`0x${string}`])[0]);
        if (plan.send === "reply-lost") throw new HttpRequestError({ url: RPC_URL, status: 504, body: {} });
        if (plan.send === "already-known") throw rpcError(-32000, "already known");
        if (plan.send === "coded-error") throw rpcError(-32603, "internal error");
        return txHash;
      }
      case "eth_getTransactionReceipt": {
        const step = plan.receipt[Math.min(seen.receiptLookups, plan.receipt.length - 1)];
        seen.receiptLookups++;
        if (step === "rpc-error") throw rpcError(-32000, "header not found");
        if (step === "null") return null;
        return {
          status: step === "reverted" ? "0x0" : "0x1", transactionHash: txHash, blockHash: `0x${"11".repeat(32)}`, blockNumber: "0x10",
          transactionIndex: "0x0", from: PAY_TO, to: USDC, cumulativeGasUsed: "0x1", gasUsed: "0x1", effectiveGasPrice: "0x1",
          logs: [], logsBloom: `0x${"00".repeat(256)}`, type: "0x2", contractAddress: null,
        };
      }
      default: throw rpcError(-32601, `the method ${method} does not exist`);
    }
  };
  return { request, seen };
}

async function pay(plan: Plan, step: "settle" | "verify" = "settle", smartWalletSignature = false) {
  const rpc = fakeBaseRpc(plan);
  // Wired as the worker wires it: one client that signs and sends, one with retries off for receipts.
  const client = createWalletClient({ account: privateKeyToAccount(generatePrivateKey()), chain: base, transport: custom({ request: rpc.request }) }).extend(publicActions);
  const receipts = createPublicClient({ chain: base, transport: custom({ request: rpc.request }, { retryCount: 0 }) });
  const facilitator = buildSettlementFacilitator(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    client as any,
    (hash) => receipts.getTransactionReceipt({ hash }),
    { rpcHost: "example", delaysMs: [0, 0, 0] },
  );

  const payer = privateKeyToAccount(generatePrivateKey());
  const validBefore = Math.floor(Date.now() / 1000) + 600;
  const nonce = `0x${"ab".repeat(32)}` as const;
  const signature = await payer.signTypedData({
    types: authorizationTypes,
    primaryType: "TransferWithAuthorization",
    domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: USDC },
    message: { from: payer.address, to: PAY_TO, value: 301000n, validAfter: 0n, validBefore: BigInt(validBefore), nonce },
  });
  const requirements = { scheme: "exact", network: "eip155:8453", asset: USDC, amount: "301000", payTo: PAY_TO, maxTimeoutSeconds: 600, extra: { name: "USD Coin", version: "2" } };
  const authorization = { from: payer.address, to: PAY_TO, value: "301000", validAfter: "0", validBefore: String(validBefore), nonce };
  // A signature longer than 65 bytes makes the library look up the payer's contract code.
  const sent = smartWalletSignature ? `${signature}${"00".repeat(40)}` : signature;
  const payload = { x402Version: 2, accepted: requirements, payload: { authorization, signature: sent } };

  const logged: string[] = [];
  const realLog = console.log;
  console.log = (line: unknown) => { logged.push(String(line)); };
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await facilitator[step](payload as any, requirements as any) as { success?: boolean; transaction?: string };
    return { result, seen: rpc.seen, logged };
  } finally {
    console.log = realLog;
  }
}
const settle = (plan: Plan) => pay(plan, "settle");

test("a healthy settlement is paid with one transfer", async () => {
  const { result, seen } = await settle({ receipt: ["ok"] });
  assert.equal(result.success, true);
  assert.equal(seen.broadcasts, 1);
});

test("an RPC error while waiting for the receipt does not turn a paid transfer into a failure", async () => {
  // The Nov 24 shape: not mined at the first look, an RPC error on the next, mined after.
  const { result, seen, logged } = await settle({ receipt: ["null", "rpc-error", "ok"] });
  assert.equal(result.success, true);
  assert.equal(seen.broadcasts, 1);
  assert.ok(logged.some((line) => line.includes("settlement_receipt_rpc_error")));
});

test("an error answering the broadcast does not turn a paid transfer into a failure", async () => {
  for (const send of ["reply-lost", "already-known", "coded-error"] as const) {
    const { result, seen } = await settle({ send, receipt: ["null", "ok"] });
    assert.equal(result.success, true, send);
    assert.equal(seen.broadcasts, 1, send);
    assert.match(String(result.transaction), /^0x[0-9a-f]{64}$/, send);
  }
});

test("a reverted transfer is never reported as paid", async () => {
  const { result, seen } = await settle({ receipt: ["reverted"] });
  assert.equal(result.success, false);
  assert.equal(seen.broadcasts, 1);
});

test("a transfer that never mines fails after a bounded number of single lookups", async () => {
  const { result, seen } = await settle({ send: "reply-lost", receipt: ["rpc-error"] });
  assert.equal(result.success, false);
  assert.equal(seen.broadcasts, 1);
  // Three delays allow four lookups, and each lookup is one RPC request.
  assert.equal(seen.receiptLookups, 4);
});

test("the RPC URL never reaches the logs or the error the client is shown", async () => {
  const { logged } = await settle({ send: "reply-lost", receipt: ["rpc-error", "ok"] });
  assert.ok(logged.length >= 2);
  assert.ok(logged.every((line) => !line.includes("rpc.example") && !line.includes("secret-key")));
  // The library copies this error's message into the 402 response.
  await assert.rejects(pay({ receipt: ["ok"], codeLookupDown: true }, "verify", true), (err: Error) => {
    assert.ok(err.message.length > 0);
    assert.ok(!err.message.includes("rpc.example") && !err.message.includes("secret-key"), err.message);
    return true;
  });
});
