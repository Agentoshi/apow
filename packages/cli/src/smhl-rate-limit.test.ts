import assert from "node:assert/strict";
import { test } from "node:test";

import { blockRunModelFor, rateLimitWaitMs } from "./smhl";

const PER_MINUTE = "429 Free tier rate limit reached (30 requests/minute per IP). Retry after 3s, or use a paid model";
const PER_HOUR = "429 Free tier rate limit reached (300 requests/hour per IP). Retry after 2506s, or use a paid model";

test("a short AI rate limit is waited out", () => {
  assert.equal(rateLimitWaitMs(PER_MINUTE), 3_000);
  assert.equal(rateLimitWaitMs("429 Too Many Requests"), 3_000);
});

test("a long AI rate limit and other errors are not waited on", () => {
  assert.equal(rateLimitWaitMs(PER_HOUR), 0);
  assert.equal(rateLimitWaitMs("Connection error."), 0);
  assert.equal(rateLimitWaitMs('402 "Payment verification failed"'), 0);
});

test("BlockRun uses the free models that have calls left, and pays only when none do", () => {
  assert.match(blockRunModelFor(1, "auto"), /^nvidia\//);
  assert.equal(blockRunModelFor(3, "auto"), "google/gemini-2.5-flash-lite");
  assert.equal(blockRunModelFor(1, "auto", ["nvidia/nemotron-3.5-lightning"]), "nvidia/nemotron-3.5-lightning");
  assert.equal(blockRunModelFor(2, "auto", ["nvidia/nemotron-3.5-lightning"]), "nvidia/nemotron-3.5-lightning");
  assert.equal(blockRunModelFor(1, "auto", []), "google/gemini-2.5-flash-lite");
  assert.equal(blockRunModelFor(1, "my/model", []), "my/model");
});

test("BlockRun stays on the free models when the wallet can't pay", () => {
  assert.match(blockRunModelFor(3, "auto", undefined, false), /^nvidia\//);
  assert.match(blockRunModelFor(5, "auto", ["nvidia/nemotron-3.5-lightning"], false), /^nvidia\//);
  assert.equal(blockRunModelFor(3, "auto", [], false), "google/gemini-2.5-flash-lite");
});

test("a busy free model is retried after a short wait", () => {
  assert.equal(rateLimitWaitMs("429 Free model capacity exhausted — retry shortly, or use a paid model (from $0.002/request)."), 3_000);
});
