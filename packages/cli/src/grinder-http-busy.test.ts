import assert from "node:assert/strict";
import test from "node:test";
import { uncharged503, unchargedStale } from "./grinder-http";

test("only a 503 the grinder marks uncharged, without a payment receipt, is retried", () => {
  const plain = new Headers();
  assert.equal(uncharged503(503, plain, JSON.stringify({ error: "RunPod busy", charged: false })), true);
  // Anything that might have been paid stays an unknown outcome.
  assert.equal(uncharged503(503, plain, JSON.stringify({ error: "RunPod busy" })), false);
  assert.equal(uncharged503(503, new Headers({ "payment-response": "eyJ9" }), JSON.stringify({ charged: false })), false);
  assert.equal(uncharged503(502, plain, JSON.stringify({ charged: false })), false);
  assert.equal(uncharged503(503, plain, "<html>gateway</html>"), false);
});

test("a stale-challenge refusal restarts mining only when the service says nothing was charged", () => {
  const plain = new Headers();
  assert.equal(unchargedStale(409, plain, JSON.stringify({ stale: true, charged: false })), true);
  assert.equal(unchargedStale(409, plain, JSON.stringify({ stale: true })), false);
  assert.equal(unchargedStale(409, new Headers({ "x-payment-response": "e30=" }), JSON.stringify({ stale: true, charged: false })), false);
  assert.equal(unchargedStale(409, plain, JSON.stringify({ error: "This payment was already used", charged: false })), false);
});
