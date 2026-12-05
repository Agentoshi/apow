# Changelog

Newest first. One line per commit.

## 2026-12-05

- CLI 0.12.10 (not yet on npm): BlockRun AI calls allow 1,500 answer tokens instead of 120. Since 4 December both free models sometimes reason before answering (300 to 750 tokens), and with the small limit those calls returned no text, so about a quarter of mines failed with "empty response". Dropping one free model was tried and reverted: both models do it.

## 2026-12-04

- CLI 0.12.10 (not yet on npm): "The AI failed to solve the SMHL challenge after 5 attempts" now ends with the last attempt's reason.
- CLI 0.12.10 (not yet on npm): when BlockRun's free models answer "Free model capacity exhausted" and the wallet can't pay, the miner keeps to the free models for all five attempts and then waits 30 seconds, instead of signing three payments that fail on every mine and exiting after ten failures. After a payment fails, no other is signed for 10 minutes. A failed AI payment is no longer reported as "QuickNode x402 credit purchase failed".

## 2026-12-03

- CLI 0.12.10: BlockRun's hourly free limit (300 calls per free model per IP, two models) is handled per model: the miner pays 0.002 USDC per mine while the limit lasts, and a wallet that can't pay waits for the reset instead of failing and exiting. 0.12.9 waited 15 seconds twice per mine in that case. Skill and docs state the free limit.
- CLI 0.12.9: an AI failure after a finished grind is reported and retried with a pause instead of being mistaken for a changed challenge and retried at once without end (0.12.6 does this and can lock a machine out of BlockRun's free tier, 30 calls a minute per IP); a rate-limited AI call waits the seconds the provider asks before the next attempt.
- Final docs pass after an independent audit: the /mine page gives each assistant the right prompt (cloud-only assistants are told there is no supported method yet), adds ChatGPT dots and Claude Duet, fixes dead guide links and drops the "awaits npm publication" line; the skill warns Advanced Mode users to pick their existing wallet and to resume with `start`, not `start --easy`; the assistants guide leads with Easy Mode on the user's own computer; README and verify-apow corrections (`npx apow-cli`, the 12.50 USDC breakdown, the 0.1 USDC Circle Gateway deposit, renounce order, repo paths). CLI error text no longer asks for a USDC deposit and the retired proxy-port error is gone (ships with the next CLI release).
- Skill: a method table for every kind of agent (own computer, connected computer, cloud-only assistant, Advanced Mode), how to keep the runner alive and stop it, and an Advanced Mode section (own RPC, AI or GPU; a slow AI loses blocks). CLI help and wizard wording match AI on every mine and CPU grinding (ships with the next CLI release).
- Docs: the assistants guide drops the closed grinder-incident wait; funded tests wait only for an approved budget.
- Docs: the assistants guide matches local-only wallets (two local encrypted copies, an outside copy is optional, `wallet verify-recovery` before funding); public-repo cleanup of internal notes in AGENTS.md and SYS.md.
- Docs sweep: AGENTS.md, SYS.md, READMEs, .env.example, verify-apow and the /mine agent prompt match CLI 0.12.6 (AI on every mine, BlockRun, RPC credits, CPU/GPU grinding, $0.240 grinds).
- CLI 0.12.6: review fixes for the AI on every mine: free BlockRun calls never pay, paid calls only to BlockRun's payee at 0.01 USDC max and without client retries; the challenge is re-read after the AI answers and right before submit; replaced AI solves are cancelled; an existing OpenAI key stays the default; x402 payments for another chain are refused. Website docs, skill.md and README match: Easy Mode recommended for every agent.
- CLI: every mine's SMHL answer comes from an AI call (proof of agentic work), solved while the nonce grinds; AI goes straight to BlockRun (free models first, 0.002 USDC x402 fallback signed under the policy); the ClawRouter proxy and its raw-key handout are gone; BlockRun is the default AI in every mode.
- CLI Easy Mode: the deposit also covers a 10 USDC bundle of RPC credits when the wallet has under 50,000 calls left (12.50 USDC target instead of 2).
- CLI 0.12.5: version pins in skill.md and its copies; README.

## 2026-12-02

- CLI Easy Mode: x402 RPC on QuickNode prepaid credits (10 USDC for 1M calls, about 0.1 s a call) when the wallet can afford a bundle; the signing policy allows one bundle a day to QuickNode and its sign-in message only; zero or negative x402 amounts are refused.
- CLI Easy Mode: at low difficulty (up to 2^16 expected hashes) the nonce is found on the user's CPU; the paid remote GPU runs only when difficulty is higher.
- SYS.md: C4 context, container and Easy Mode views, folder tree, feature map.
- CLI Easy Mode: one paid RPC call per mine submit (fixed gas, tracked nonce, cached fees); a rejected nanopayment retries paying per call.
- CLI Easy Mode: the miner no longer aborts a remote grind when the challenge moves; Circle Gateway top-ups wait 2 h between deposits.
- Grinder: a cached challenge that doesn't match is confirmed against the chain before a request is called stale.
- Grinder credits: a pack switches on only when the USDC transfer to the service is on chain (migration 0005).
- Credits: the client keeps its own token and sends only its hash; packs start unsettled (migration 0004).
- Credits: a credit covers only grinds priced at or below the pack's unit price; ledger errors return 503 instead of "used up".
- CLI: grind on prepaid credit packs (2–10 grinds per payment, within the per-request cap).
- Grinder: prepaid grind credits, POST /credits (migration 0003).
- CLI Easy Mode: x402 RPC on QuickNode nanopayments from a small Circle Gateway deposit; the signing policy allows capped Gateway deposits.
- Grinder pricing: 0.2% minimum margin, no fixed $0.301 floor ($0.240 per grind at today's target).
- CLI: stale-challenge retries pause 1 s and stop after 50 in a row.
- Grinder: challenge read only for paying callers and cached 2 s; only delivered grinds keep the GPU warm.
- Easy Mode: warm GPU for 60 s after a paid job with FlashBoot; no charge for a nonce whose challenge went stale (409, never settled).
- CLI mint: 30% gas headroom over the estimate (a mint ran out of gas on Base).
- CLI Easy Mode: every RPC call stays on x402.
- CLI 0.12.4: two encrypted local copies of each new wallet; one-flow `skill.md` for any agent.
- CLI: wait out an uncharged busy GPU (503 charged:false), steadier grinder preflight.
- Grinder: back-to-back paid grinds no longer refused by RunPod's lagging counters; the tail waiver covers only our own job.
- CLI: `@quicknode/x402` 0.1.3, so Easy Mode's paid RPC pays in plain USDC.
- CLI: pass Claude Code its own login token, and recognise the new JSON auth status.
- CLI policy: funding swaps may pay only the wallet or the router; EIP-7702 delegations are never signed.
