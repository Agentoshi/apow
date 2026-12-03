import assert from "node:assert/strict";
import test from "node:test";
import { withGasHeadroom } from "./mint";

test("the mint gas limit carries 30% headroom over the estimate", () => {
  assert.equal(withGasHeadroom(255_477n), 332_120n);
  assert.ok(withGasHeadroom(255_477n) > 255_477n);
});
