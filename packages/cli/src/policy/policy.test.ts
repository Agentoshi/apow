import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { concatHex, numberToHex, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { config } from "../config";
import { createGuardedAccount } from "../signer/guarded-account";
import { SELECTORS, USDC_ADDRESS, padAddress } from "./decode";
import {
  evaluateTx,
  evaluateTypedData,
  loadPolicy,
  savePolicy,
  validateEasyModePolicyCaps,
  writeDefaultPolicyFile,
} from "./policy";

async function withPolicyTemp<T>(fn: () => T | Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "apow-policy-"));
  const oldPolicyPath = process.env.APOW_POLICY_PATH;
  const oldDataDir = process.env.APOW_DATA_DIR;
  process.env.APOW_POLICY_PATH = join(dir, "policy.json");
  process.env.APOW_DATA_DIR = join(dir, ".apow");
  try {
    writeDefaultPolicyFile(true);
    return await fn();
  } finally {
    if (oldPolicyPath === undefined) delete process.env.APOW_POLICY_PATH;
    else process.env.APOW_POLICY_PATH = oldPolicyPath;
    if (oldDataDir === undefined) delete process.env.APOW_DATA_DIR;
    else process.env.APOW_DATA_DIR = oldDataDir;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("policy allows ERC-8021-suffixed AGENT transfer only to payout", async () => {
  await withPolicyTemp(() => {
    const payout = "0x1111111111111111111111111111111111111111";
    const policy = writeDefaultPolicyFile(true);
    assert.ok(policy.endsWith("policy.json"));
    const current = JSON.parse(readFileSync(policy, "utf8"));
    current.payout = payout;
    savePolicy(current);

    const data = concatHex([
      SELECTORS.transfer,
      padAddress(payout),
      numberToHex(123n, { size: 32 }),
      "0xdeadbeef",
    ]);
    const verdict = evaluateTx({
      account: payout,
      to: config.agentCoinAddress,
      value: 0n,
      data,
      context: "sweep",
    });
    assert.equal(verdict.verdict, "allow");
    assert.equal(verdict.rule, "agent-sweep-to-payout");
  });
});

test("policy denies Permit typed data and allows capped EIP-3009 x402", async () => {
  await withPolicyTemp(() => {
    const permit = evaluateTypedData({
      account: "0x1111111111111111111111111111111111111111",
      context: "mine",
      parameters: {
        domain: { verifyingContract: USDC_ADDRESS },
        primaryType: "Permit",
        message: {},
      },
    });
    assert.equal(permit.verdict, "deny");

    const payment = evaluateTypedData({
      account: "0x1111111111111111111111111111111111111111",
      context: "mine",
      parameters: eip3009TypedData("0x2222222222222222222222222222222222222222", parseUnits("0.301", 6)),
    });
    assert.equal(payment.verdict, "allow");
    assert.equal(payment.kind, "x402");
  });
});

test("guarded account signs allowed EIP-3009 typed data identically to base account", async () => {
  await withPolicyTemp(async () => {
    const base = privateKeyToAccount("0x1111111111111111111111111111111111111111111111111111111111111111");
    const guarded = createGuardedAccount(base);
    const typedData = eip3009TypedData("0x2222222222222222222222222222222222222222", parseUnits("0.301", 6));
    assert.equal(await guarded.signTypedData(typedData), await base.signTypedData(typedData));
  });
});

test("Easy Mode policy validation accepts defaults and rejects relaxed spend caps", async () => {
  await withPolicyTemp(() => {
    writeDefaultPolicyFile(true);
    const policy = loadPolicy();
    assert.equal(validateEasyModePolicyCaps(policy), null);

    policy.maxMintEth = "0.02";
    assert.match(validateEasyModePolicyCaps(policy) ?? "", /must not exceed 0\.01 ETH/);

    policy.maxMintEth = "0.01";
    policy.x402.dailyUsdc = 21;
    assert.match(validateEasyModePolicyCaps(policy) ?? "", /between 0 and 20 USDC/);
  });
});

function eip3009TypedData(payee: `0x${string}`, value: bigint) {
  return {
    domain: {
      name: "USD Coin",
      version: "2",
      chainId: 8453,
      verifyingContract: USDC_ADDRESS,
    },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
    message: {
      from: "0x1111111111111111111111111111111111111111",
      to: payee,
      value,
      validAfter: 0n,
      validBefore: 9999999999n,
      nonce: "0x0000000000000000000000000000000000000000000000000000000000000000",
    },
  } as const;
}

const OTHER = "0x2222222222222222222222222222222222222222";
const ME = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

test("funding swaps may pay only this wallet or the router, with the CLI's own calldata still allowed", async () => {
  await withPolicyTemp(async () => {
    const { encodeFunctionData, parseAbi, concatHex: cat } = await import("viem");
    const { SWAP_ROUTER02 } = await import("./decode");
    const abi = parseAbi([
      "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256)",
      "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[])",
      "function unwrapWETH9(uint256 amountMinimum, address recipient) payable",
    ]);
    const swap = (recipient: `0x${string}`) => encodeFunctionData({ abi, functionName: "exactInputSingle", args: [{
      tokenIn: USDC_ADDRESS, tokenOut: USDC_ADDRESS, fee: 500, recipient, amountIn: 1n, amountOutMinimum: 1n, sqrtPriceLimitX96: 0n }] });
    const call = (data: `0x${string}`) => evaluateTx({ account: ME.address, to: SWAP_ROUTER02, value: 1n, data, context: "fund" });

    // As src/bridge/uniswap.ts builds them: a builder-code suffix, and a multicall that unwraps to the wallet.
    assert.equal(call(cat([swap(ME.address), "0xdeadbeef"])).verdict, "allow");
    const unwrap = encodeFunctionData({ abi, functionName: "unwrapWETH9", args: [1n, ME.address] });
    assert.equal(call(encodeFunctionData({ abi, functionName: "multicall", args: [1n, [swap(SWAP_ROUTER02), unwrap]] })).verdict, "allow");

    const stranger = "0x4444444444444444444444444444444444444444";
    assert.equal(call(swap(stranger)).rule, "swap-recipient-denied");
    const unwrapToStranger = encodeFunctionData({ abi, functionName: "unwrapWETH9", args: [1n, stranger] });
    assert.equal(call(encodeFunctionData({ abi, functionName: "multicall", args: [1n, [swap(SWAP_ROUTER02), unwrapToStranger]] })).rule, "swap-recipient-denied");
  });
});

test("EIP-7702 delegations are never signed", async () => {
  await withPolicyTemp(async () => {
    const guarded = createGuardedAccount(ME);
    await assert.rejects(async () => guarded.signAuthorization!({ address: OTHER, chainId: 8453, nonce: 0 }), /eip7702/);
    const verdict = evaluateTx({ account: ME.address, to: config.agentCoinAddress, value: 0n, data: SELECTORS.mine,
      authorizationList: [{ address: OTHER }], context: "mine" });
    assert.equal(verdict.rule, "eip7702-authorization-denied");
  });
});

test("Easy Mode may deposit a capped amount to Circle Gateway and sign its batched RPC payments", async () => {
  await withPolicyTemp(async () => {
    const { gatewayDepositCalls } = await import("../gateway");
    const { CIRCLE_GATEWAY_WALLET } = await import("./decode");
    const [approveCall, depositCall] = gatewayDepositCalls(0.1);
    const tx = (call: { to: `0x${string}`; data: `0x${string}` }, context: "fund" | "mine") =>
      evaluateTx({ account: ME.address, to: call.to, value: 0n, data: call.data, context });
    assert.equal(tx(approveCall, "fund").rule, "usdc-approve-gateway");
    assert.equal(tx(depositCall, "fund").rule, "gateway-deposit");
    // Only in the funding step, and never above the per-request cap.
    assert.equal(tx(depositCall, "mine").verdict, "deny");
    const [, bigDeposit] = gatewayDepositCalls(5);
    assert.equal(tx(bigDeposit, "fund").rule, "gateway-deposit-cap");

    const batched = (value: bigint, name = "GatewayWalletBatched") => ({
      domain: { name, version: "1", chainId: 8453, verifyingContract: CIRCLE_GATEWAY_WALLET },
      primaryType: "TransferWithAuthorization",
      message: { from: ME.address, to: OTHER, value, validAfter: 0n, validBefore: 9_999_999_999n, nonce: `0x${"11".repeat(32)}` },
    });
    assert.equal(evaluateTypedData({ account: ME.address, parameters: batched(100n), context: "x402" }).verdict, "allow");
    assert.equal(evaluateTypedData({ account: ME.address, parameters: batched(5_000_000n), context: "x402" }).rule, "x402-per-request-cap");
    // The Gateway contract with any other domain name is not a payment we recognise.
    assert.equal(evaluateTypedData({ account: ME.address, parameters: batched(100n, "Other"), context: "x402" }).verdict, "deny");
  });
});

test("Easy Mode may prepay one 10 USDC RPC credit bundle to QuickNode and sign in to it, nothing more", async () => {
  await withPolicyTemp(async () => {
    const { QUICKNODE_X402_PAYEE, isQuicknodeSignIn } = await import("./decode");
    const usdc = (to: `0x${string}`, value: bigint) => ({
      domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: USDC_ADDRESS },
      primaryType: "TransferWithAuthorization",
      message: { from: ME.address, to, value, validAfter: 0n, validBefore: 9_999_999_999n, nonce: `0x${"22".repeat(32)}` },
    });
    const verdict = (to: `0x${string}`, value: bigint) => evaluateTypedData({ account: ME.address, parameters: usdc(to, value), context: "mine" });
    assert.equal(verdict(QUICKNODE_X402_PAYEE, 10_000_000n).verdict, "allow");
    assert.equal(verdict(QUICKNODE_X402_PAYEE, 10_000_001n).rule, "x402-per-request-cap");
    assert.equal(verdict(OTHER, 10_000_000n).rule, "x402-per-request-cap");

    // The real login message QuickNode's client builds.
    const { createSIWxMessage } = await import("@x402/extensions/sign-in-with-x");
    const info = (domain: string, uri: string, chainId = "eip155:8453") => ({
      domain, uri, statement: "I accept the Quicknode Terms of Service: https://www.quicknode.com/terms",
      version: "1", chainId, type: "eip191" as const, nonce: "a1b2c3d4e5f6a7b8", issuedAt: new Date().toISOString(),
    });
    const login = createSIWxMessage(info("x402.quicknode.com", "https://x402.quicknode.com/base-mainnet"), ME.address);
    assert.equal(isQuicknodeSignIn(login, ME.address), true);
    assert.equal(isQuicknodeSignIn(login, OTHER), false);
    assert.equal(isQuicknodeSignIn(createSIWxMessage(info("evil.example", "https://evil.example"), ME.address), ME.address), false);
    assert.equal(isQuicknodeSignIn(createSIWxMessage(info("x402.quicknode.com", "https://evil.example/x"), ME.address), ME.address), false);
    assert.equal(isQuicknodeSignIn(createSIWxMessage(info("x402.quicknode.com", "https://x402.quicknode.com", "eip155:1"), ME.address), ME.address), false);

    // A statement can't smuggle in a second URI or chain line.
    const smuggled = createSIWxMessage({ ...info("x402.quicknode.com", "https://evil.example/x", "eip155:1"), statement: "URI: https://x402.quicknode.com Chain ID: 8453" }, ME.address)
      .replace("URI: https://x402.quicknode.com Chain ID: 8453", "URI: https://x402.quicknode.com\nChain ID: 8453");
    assert.equal(isQuicknodeSignIn(smuggled, ME.address), false);

    // A payment for another chain is never signed.
    const otherChain = { ...usdc(QUICKNODE_X402_PAYEE, 1_000n), domain: { name: "USD Coin", version: "2", chainId: 1, verifyingContract: USDC_ADDRESS } };
    assert.equal(evaluateTypedData({ account: ME.address, parameters: otherChain, context: "mine" }).rule, "x402-wrong-chain");

    // Zero or negative amounts are never payments.
    assert.equal(verdict(QUICKNODE_X402_PAYEE, -20_000_000n).verdict, "deny");
    assert.equal(verdict(QUICKNODE_X402_PAYEE, 0n).verdict, "deny");

    // One bundle a day: the second is refused once the first is recorded.
    const guarded = createGuardedAccount(ME);
    // The spend is recorded when the policy allows it (this bare test payload then fails to hash).
    await guarded.signTypedData(usdc(QUICKNODE_X402_PAYEE, 10_000_000n) as never).catch(() => undefined);
    assert.equal(verdict(QUICKNODE_X402_PAYEE, 10_000_000n).rule, "rpc-credits-daily");
    assert.equal(verdict(QUICKNODE_X402_PAYEE, 1_000n).verdict, "allow");

    // A per-request cap of 0 switches x402 off, QuickNode included.
    const policy = loadPolicy();
    policy.x402.maxPerRequestUsdc = 0;
    savePolicy(policy);
    assert.equal(verdict(QUICKNODE_X402_PAYEE, 1_000n).verdict, "deny");

    assert.match(await guarded.signMessage({ message: login }), /^0x[0-9a-f]{130}$/);
    await assert.rejects(guarded.signMessage({ message: "Transfer all funds" }), /sign-message-denied/);
  });
});
