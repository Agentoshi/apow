// Back-to-back paid grinds: RunPod's health counters lag a few seconds behind a
// finished job, so the next customer must not be refused for our own job's tail,
// while a worker burning with no recent paid job is still refused.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { assessRunpodSafety, getPricingConfig, inOwnJobTail } from "./index.js";
import type { RunpodTelemetry } from "./index.js";

function ledgerDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0001_economics.sql", import.meta.url), "utf8"));
  const db = {
    prepare: (sql: string) => ({
      bind: (...values: string[]) => ({
        first: async () => sqlite.prepare(sql).get(...values),
      }),
    }),
  };
  // Fill every other required column with a placeholder of its type.
  const required = (sqlite.prepare("PRAGMA table_info(grind_economics)").all() as Array<{ name: string; type: string; notnull: number }>)
    .filter((c) => c.notnull && !["request_id", "created_at", "updated_at", "status"].includes(c.name));
  const add = (status: string, createdAt: string, updatedAt: string) => sqlite.prepare(
    `INSERT INTO grind_economics (request_id, created_at, updated_at, status${required.map((c) => `, ${c.name}`).join("")})
     VALUES (?, ?, ?, ?${required.map(() => ", ?").join("")})`,
  ).run(`r-${Math.random()}`, createdAt, updatedAt, status, ...required.map((c) => (/INT|REAL|NUM/i.test(c.type) ? 0 : "x")));
  return { db, add };
}

const pricing = getPricingConfig({});
const busyAfterJob = {
  endpointId: "e",
  config: { workersMin: 0, workersMax: 1, idleTimeout: 5, gpuTypeIds: ["ADA_24"], flashboot: false, executionTimeoutMs: 300000 },
  health: { jobs: { inProgress: 1 }, workers: { running: 1 } },
} as unknown as RunpodTelemetry;

test("a paid job that just ended lets the next paid request through", async () => {
  const { db, add } = ledgerDb();
  const now = Date.parse("2026-12-02T04:13:30Z");
  add("success", "2026-12-02T04:13:19Z", "2026-12-02T04:13:22Z");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tail = await inOwnJobTail({ ECONOMICS_DB: db } as any, pricing, now);
  assert.equal(tail, true);
  assert.equal(assessRunpodSafety(busyAfterJob, pricing).safe, false);
  assert.equal(assessRunpodSafety(busyAfterJob, pricing, { ownJobTail: tail }).reasons.some((r) => r.startsWith("RunPod")), false);
});

test("a busy worker with no recent paid job, or with one still running, is still refused", async () => {
  const now = Date.parse("2026-12-02T04:20:00Z");
  const old = ledgerDb();
  old.add("success", "2026-12-02T04:13:19Z", "2026-12-02T04:13:22Z");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  assert.equal(await inOwnJobTail({ ECONOMICS_DB: old.db } as any, pricing, now), false);

  const running = ledgerDb();
  running.add("success", "2026-12-02T04:19:50Z", "2026-12-02T04:19:55Z");
  running.add("paid_started", "2026-12-02T04:19:58Z", "2026-12-02T04:19:58Z");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  assert.equal(await inOwnJobTail({ ECONOMICS_DB: running.db } as any, pricing, now), false);
});

test("the tail waiver never covers more than our own job, or rows that never reached RunPod", async () => {
  const now = Date.parse("2026-12-02T04:13:30Z");
  const crowded = { ...busyAfterJob, health: { jobs: { inQueue: 6, inProgress: 1 }, workers: { running: 1, initializing: 2 } } } as unknown as RunpodTelemetry;
  assert.equal(assessRunpodSafety(crowded, pricing, { ownJobTail: true }).safe, false);

  const { db, add } = ledgerDb();
  add("error", "2026-12-02T04:13:19Z", "2026-12-02T04:13:21Z"); // e.g. capacity resume failed: no RunPod job
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  assert.equal(await inOwnJobTail({ ECONOMICS_DB: db } as any, pricing, now), false);
});
