// Prepaid grind credits on the real migration and a real SQLite engine: a pack buys exactly
// its number of grinds, a failed grind gives its credit back, and only a hash is stored.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createHash } from "node:crypto";
import { creditInfo, creditsLeft, issueCredits, markCreditsSettled, MAX_CREDIT_PACK, readCreditRequest, refundCredit, spendCredit } from "./index.js";

function creditsDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0003_grind_credits.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../migrations/0004_credit_settlement.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../migrations/0005_credit_payment_block.sql", import.meta.url), "utf8"));
  const db = {
    prepare: (sql: string) => ({
      bind: (...values: Array<string | number>) => ({
        run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }),
        first: async () => sqlite.prepare(sql).get(...values),
      }),
    }),
  };
  return { db: db as unknown as D1Database, sqlite };
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const pack = (db: D1Database, token: string, grinds: number) => issueCredits(db, {
  tokenHash: hash(token), payer: "0xABCDEF0000000000000000000000000000000001", authNonce: `0x${"AB".repeat(32)}`,
  grinds, unitPriceUsd: 0.24, now: "2026-12-02T00:00:00Z", fromBlock: 1n,
});

test("a pack grinds only after its payment settles, buys exactly its grinds, and refunds failures", async () => {
  const { db, sqlite } = creditsDb();
  const token = "gc_" + "7".repeat(64);
  assert.equal(await pack(db, token, 3), true);
  // The client's token itself is never stored, only its hash.
  assert.equal(JSON.stringify(sqlite.prepare("SELECT * FROM grind_credits").all()).includes(token), false);
  // Not settled yet: nothing can be spent.
  assert.equal(await spendCredit(db, token, "t0"), false);
  assert.equal((await creditInfo(db, token))?.settled, false);
  await markCreditsSettled(db, token, "t1");

  assert.equal(await spendCredit(db, token, "t1"), true);
  assert.equal(await spendCredit(db, token, "t2"), true);
  await refundCredit(db, token, "t3"); // the second grind went stale
  assert.equal(await creditsLeft(db, token), 2);
  assert.equal(await spendCredit(db, token, "t4"), true);
  assert.equal(await spendCredit(db, token, "t5"), true);
  assert.equal(await spendCredit(db, token, "t6"), false);
  assert.equal(await creditsLeft(db, token), 0);
  for (let i = 0; i < 4; i++) await refundCredit(db, token, `r${i}`);
  assert.equal(await creditsLeft(db, token), 3); // never above what was paid for
  // Reusing a token hash creates nothing.
  assert.equal(await pack(db, token, 10), false);
});

test("unknown tokens spend nothing and pack sizes are bounded", async () => {
  const { db } = creditsDb();
  assert.equal(await spendCredit(db, "gc_" + "00".repeat(32), "t"), false);
  assert.equal(await creditsLeft(db, "gc_nope"), null);
  const address = "0x" + "11".repeat(20);
  const token_hash = hash("gc_x");
  assert.deepEqual(readCreditRequest({ address, grinds: 2, token_hash }), { address, grinds: 2, tokenHash: token_hash });
  assert.ok("error" in readCreditRequest({ address, grinds: 2 }));
  assert.ok("error" in readCreditRequest({ address, grinds: 0, token_hash }));
  assert.ok("error" in readCreditRequest({ address, grinds: MAX_CREDIT_PACK + 1, token_hash }));
  assert.ok("error" in readCreditRequest({ address, grinds: 1.5, token_hash }));
  assert.ok("error" in readCreditRequest({ address: "0x12", grinds: 1, token_hash }));
});

test("a credit never pays for a grind priced above what the pack was bought at", async () => {
  const { creditCoversTarget, getPricingConfig, quotePriceFromTarget } = await import("./index.js");
  const pricing = getPricingConfig({ PRICE_FLOOR_USD: "0.001", PRICE_MARKUP: "1.002" });
  const live = 110304658967753307479899271161215460595614898698132266073762389242314n;
  const unit = quotePriceFromTarget(live, pricing).priceUsd;
  assert.equal(creditCoversTarget(unit, live, pricing), true);
  assert.equal(creditCoversTarget(unit, live * 4n, pricing), true); // easier
  assert.equal(creditCoversTarget(unit, 1n, pricing), false); // effectively impossible
  assert.equal(creditCoversTarget(unit, live / 1000n, pricing), false); // 1000x harder
});

test("a pack switches on only when USDC actually moved to the service, never on a cancelled authorization", async () => {
  const { paymentSettledOnChain } = await import("./index.js");
  const { encodeEventTopics, encodeAbiParameters, parseAbiItem } = await import("viem");
  const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  const payer = "0x" + "aa".repeat(20);
  const service = "0x" + "bb".repeat(20);
  const nonce = `0x${"cd".repeat(32)}`;
  const transfer = (to: string, value: bigint) => ({
    address: USDC,
    topics: encodeEventTopics({ abi: [parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)")], eventName: "Transfer", args: { from: payer as `0x${string}`, to: to as `0x${string}` } }) as string[],
    data: encodeAbiParameters([{ type: "uint256" }], [value]),
  });
  const client = (usedLogs: number, logs: unknown[], status = "success") => ({
    getLogs: async () => Array.from({ length: usedLogs }, () => ({ transactionHash: `0x${"11".repeat(32)}` as `0x${string}` })),
    getTransactionReceipt: async () => ({ status, logs: logs as never }),
  });
  const args = { payer, authNonce: nonce, fromBlock: 1n, serviceWallet: service, minAtomic: 960_000n };
  assert.equal(await paymentSettledOnChain(client(1, [transfer(service, 960_000n)]) as never, args), true);
  // Cancelled: no AuthorizationUsed log at all.
  assert.equal(await paymentSettledOnChain(client(0, []) as never, args), false);
  // Used, but the money went elsewhere, was short, or the transaction failed.
  assert.equal(await paymentSettledOnChain(client(1, [transfer("0x" + "cc".repeat(20), 960_000n)]) as never, args), false);
  assert.equal(await paymentSettledOnChain(client(1, [transfer(service, 959_999n)]) as never, args), false);
  assert.equal(await paymentSettledOnChain(client(1, [transfer(service, 960_000n)], "reverted") as never, args), false);
});
