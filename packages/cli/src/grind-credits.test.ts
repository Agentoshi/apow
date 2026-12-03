import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buyCredits, dropCredit, getStoredCredit, noteCreditUsed, packSize } from "./grind-credits";

test("a credit pack never costs more than the per-request cap and holds 1 to 10 grinds", () => {
  assert.equal(packSize(0.358, 1), 2);
  assert.equal(packSize(0.301, 1), 3);
  assert.equal(packSize(0.05, 1), 10);
  assert.equal(packSize(2, 1), 1);
  assert.equal(packSize(Number.NaN, 1), 1);
});

test("a bought pack is stored privately, spent locally, and forgotten when the service says it's empty", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apow-credits-"));
  const oldDir = process.env.APOW_DATA_DIR;
  const oldPolicy = process.env.APOW_POLICY_PATH;
  process.env.APOW_DATA_DIR = dir;
  process.env.APOW_POLICY_PATH = join(dir, "policy.json");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ price: "$0.301" }), { status: 200 })) as typeof fetch;
  try {
    const address = "0x" + "12".repeat(20);
    const url = "https://grind.example/grind";
    let bought: unknown;
    const paidFetch = (async (_url: string, init: RequestInit) => {
      bought = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ grinds: 3 }), { status: 200 });
    }) as unknown as typeof fetch;
    const token = await buyCredits(paidFetch, address, url);
    assert.match(String(token), /^gc_[0-9a-f]{64}$/);
    const sent = bought as { address: string; grinds: number; token_hash: string };
    assert.equal(sent.grinds, 3);
    assert.equal(sent.token_hash, createHash("sha256").update(String(token)).digest("hex"));
    assert.equal(statSync(join(dir, "grind-credits.json")).mode & 0o777, 0o600);
    assert.equal(getStoredCredit(address, url), token);
    noteCreditUsed(address, url); noteCreditUsed(address, url); noteCreditUsed(address, url);
    assert.equal(getStoredCredit(address, url), null);
    dropCredit(address, url);
    assert.equal(getStoredCredit(address, url), null);
  } finally {
    globalThis.fetch = realFetch;
    if (oldDir === undefined) delete process.env.APOW_DATA_DIR; else process.env.APOW_DATA_DIR = oldDir;
    if (oldPolicy === undefined) delete process.env.APOW_POLICY_PATH; else process.env.APOW_POLICY_PATH = oldPolicy;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a pack that may have been paid keeps its token; one surely unpaid is forgotten", async () => {
  const dir = mkdtempSync(join(tmpdir(), "apow-credits-"));
  const oldDir = process.env.APOW_DATA_DIR;
  const oldPolicy = process.env.APOW_POLICY_PATH;
  process.env.APOW_DATA_DIR = dir;
  process.env.APOW_POLICY_PATH = join(dir, "policy.json");
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ price: "$0.240" }), { status: 200 })) as typeof fetch;
  const address = "0x" + "34".repeat(20);
  const url = "https://grind.example/grind";
  const replyWith = (status: number, body: unknown) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  try {
    // Unsettled replies: nothing was paid, so the token is dropped and paying per grind is safe.
    for (const [status, body] of [[404, {}], [503, { charged: false }], [402, { charged: false }]] as const) {
      assert.equal(await buyCredits(replyWith(status, body), address, url), null);
      assert.equal(getStoredCredit(address, url), null);
    }
    // A final 402 after signing, or a lost reply: keep the token, the service confirms from the chain.
    const kept = await buyCredits(replyWith(402, {}), address, url);
    assert.match(String(kept), /^gc_/);
    assert.equal(getStoredCredit(address, url), kept);
    const kept2 = await buyCredits((async () => { throw new Error("socket hang up"); }) as unknown as typeof fetch, address, url);
    assert.equal(getStoredCredit(address, url), kept2);
  } finally {
    globalThis.fetch = realFetch;
    if (oldDir === undefined) delete process.env.APOW_DATA_DIR; else process.env.APOW_DATA_DIR = oldDir;
    if (oldPolicy === undefined) delete process.env.APOW_POLICY_PATH; else process.env.APOW_POLICY_PATH = oldPolicy;
    rmSync(dir, { recursive: true, force: true });
  }
});
