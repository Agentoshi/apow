// Easy Mode has to win races against local miners: the GPU stays warm between a miner's grinds
// with FlashBoot on, and nobody is charged for a nonce whose challenge has already moved on.
import assert from "node:assert/strict";
import test from "node:test";
import { buildRunpodCapacityPatch, challengeIsCurrent } from "./index.js";

test("capacity updates keep the worker warm for the priced idle tail and turn FlashBoot on", () => {
  const patch = buildRunpodCapacityPatch({ RUNPOD_POST_JOB_IDLE_SECS: "60", RUNPOD_FLASHBOOT: "flashboot" }, {} as never, 1) as {
    workers: { idleTimeout: number; max: number }; flashboot?: string;
  };
  assert.equal(patch.workers.idleTimeout, 60);
  assert.equal(patch.workers.max, 1);
  assert.equal(patch.flashboot, "FLASHBOOT");
  // An unknown mode is never sent.
  assert.equal((buildRunpodCapacityPatch({ RUNPOD_FLASHBOOT: "turbo" }, {} as never, 0) as { flashboot?: string }).flashboot, undefined);
});

test("a challenge that moved on is reported stale; an RPC failure is unknown, not stale", async () => {
  const live = `0x${"ab".repeat(32)}`;
  assert.equal(await challengeIsCurrent({}, live, async () => live.toUpperCase().replace("0X", "0x")), true);
  assert.equal(await challengeIsCurrent({}, live, async () => `0x${"cd".repeat(32)}`), false);
  const realLog = console.log; console.log = () => {};
  try {
    assert.equal(await challengeIsCurrent({}, live, async () => { throw new Error("rpc down"); }), null);
  } finally { console.log = realLog; }
});
