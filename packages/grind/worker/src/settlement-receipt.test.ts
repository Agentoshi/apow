import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { claimPayment, describeRpcError, readPaymentClaim, rpcProviderDomain, waitForSettlementReceipt } from "./index.js";

const hash = "0x557c50448380e2022f3204bf025694654293fa0688beb84d0e31ef7b91c92d45";
const notFound = () => Object.assign(new Error("receipt not found"), { name: "TransactionReceiptNotFoundError" });
const rateLimited = () => Object.assign(new Error("request limit reached\nURL: https://rpc.example/key-123"), { code: -32011 });
const quiet = { delaysMs: [0, 0, 0, 0] };

test("a transient RPC error after the USDC transfer still returns the receipt", async () => {
  const replies = [rateLimited(), notFound(), { status: "success" }];
  let calls = 0;
  const receipt = await waitForSettlementReceipt(async () => {
    const reply = replies[calls++];
    if (reply instanceof Error) throw reply;
    return reply;
  }, hash, quiet);
  assert.equal(receipt.status, "success");
  assert.equal(calls, 3);
});

test("settlement wait gives up after its bounded call budget", async () => {
  let calls = 0;
  await assert.rejects(waitForSettlementReceipt(async () => { calls++; throw rateLimited(); }, hash, quiet));
  assert.equal(calls, 5);
});

test("RPC errors and provider names never expose the RPC URL", () => {
  const text = describeRpcError(rateLimited());
  assert.ok(!text.includes("key-123"));
  assert.match(text, /-32011/);
  assert.equal(rpcProviderDomain("https://base-mainnet.core.chainstack.com/secret-key"), "chainstack.com");
});

// The real migration on a real SQLite engine, behind the two D1 calls the worker uses.
function paymentClaimsDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0002_payment_claims.sql", import.meta.url), "utf8"));
  return {
    prepare: (sql: string) => ({
      bind: (...values: string[]) => ({
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
      }),
    }),
  };
}

test("one signed payment buys one grind, however the copy is encoded", async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = paymentClaimsDb() as any;
  const authorization = { from: "0x1111111111111111111111111111111111111111", to: "0x00000000000000000000000000000000000000aa", value: "301000", nonce: `0x${"AB".repeat(32)}` };
  const header = (auth: object, spacing?: number) => btoa(JSON.stringify({ x402Version: 2, payload: { signature: "0x00", authorization: auth } }, null, spacing));
  const first = readPaymentClaim(header(authorization));
  const reencoded = readPaymentClaim(header({ ...authorization, from: authorization.from.toLowerCase(), nonce: authorization.nonce.toLowerCase() }, 2));
  const next = readPaymentClaim(header({ ...authorization, nonce: `0x${"cd".repeat(32)}` }));
  assert.ok(first && reencoded && next);
  assert.equal(await claimPayment(db, first, "request-1", "2026-11-26T00:00:00Z"), true);
  assert.equal(await claimPayment(db, reencoded, "request-2", "2026-11-26T00:00:01Z"), false);
  assert.equal(await claimPayment(db, next, "request-3", "2026-11-26T00:00:02Z"), true);
  assert.equal(readPaymentClaim(undefined), null);
  assert.equal(readPaymentClaim("not base64 json"), null);
});
