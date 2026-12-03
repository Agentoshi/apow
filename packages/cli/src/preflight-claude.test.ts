import assert from "node:assert/strict";
import test from "node:test";
import { isClaudeSubscriptionStatus } from "./preflight";

test("a Claude subscription login is recognised in old text and new JSON status output", () => {
  assert.equal(isClaudeSubscriptionStatus("Logged in with Claude.ai subscription"), true);
  assert.equal(isClaudeSubscriptionStatus(JSON.stringify({ loggedIn: true, authMethod: "oauth_token", apiProvider: "firstParty" })), true);
  assert.equal(isClaudeSubscriptionStatus(JSON.stringify({ loggedIn: true, authMethod: "api_key" })), false);
  assert.equal(isClaudeSubscriptionStatus(JSON.stringify({ loggedIn: false, authMethod: "oauth_token" })), false);
  assert.equal(isClaudeSubscriptionStatus("not json"), false);
});
