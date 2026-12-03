import assert from "node:assert/strict";
import test from "node:test";
import { encodePacked, keccak256 } from "viem";
import { grindNonceParallel, isLowDifficulty } from "./grinder";

const MAX_TARGET = 2n ** 256n - 1n;

test("Easy Mode grinds on the CPU only while difficulty is low", () => {
  assert.equal(isLowDifficulty(MAX_TARGET), true); // 2^0, today's live difficulty
  assert.equal(isLowDifficulty(2n ** 240n), true); // 2^16 expected hashes
  assert.equal(isLowDifficulty(2n ** 239n), false); // 2^17: the remote GPU earns its fee
  assert.equal(isLowDifficulty(0n), false);
});

test("the CPU finds a valid nonce at low difficulty in well under a second", async () => {
  const challengeNumber = keccak256("0x01");
  const minerAddress = "0x1111111111111111111111111111111111111111" as const;
  const target = 2n ** 244n; // about 4,096 expected hashes
  const result = await grindNonceParallel({ challengeNumber, target, minerAddress, threads: 2 });
  const digest = BigInt(keccak256(encodePacked(["bytes32", "address", "uint256"], [challengeNumber, minerAddress, result.nonce])));
  assert.ok(digest < target, "nonce must meet the target");
  assert.ok(result.elapsed < 1, `took ${result.elapsed}s`);
});
