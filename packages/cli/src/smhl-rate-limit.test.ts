import assert from "node:assert/strict";
import { test } from "node:test";

import { rateLimitWaitMs } from "./smhl";

test("a rate-limited AI call waits as long as the provider asked", () => {
  const blockRun = "429 Free tier rate limit reached (30 requests/minute per IP). Retry after 3s, or use a paid model";
  assert.equal(rateLimitWaitMs(blockRun), 3_000);
  assert.equal(rateLimitWaitMs("429 Too Many Requests"), 3_000);
  assert.equal(rateLimitWaitMs("Rate limit exceeded. Retry after 120s"), 15_000);
});

test("other AI errors don't wait", () => {
  assert.equal(rateLimitWaitMs("Connection error."), 0);
  assert.equal(rateLimitWaitMs("402 payment required"), 0);
});
