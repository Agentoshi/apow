# APoW monorepo

<!-- context:start -->
## Context here
- `README.md`: the description for people outside.
- `.agents/skills/`: skills that load when a task matches: verify-apow.
- `../AGENTS.md`: the workspace rules and map (already loaded).
<!-- context:end -->

Live code for every APoW product. Public and MIT-licensed: github.com/Agentoshi/apow. Each folder keeps its own `package.json` and lockfile with no root workspace, so run commands inside the folder. Keep a change inside its folder unless the task spans folders.

| Folder | What | Ships to |
|---|---|---|
| `apps/website` | apow.io: Next.js static site, docs, public `skill.md` | Cloudflare Pages `apow-splash` (apow.io): `npm run deploy` |
| `apps/mini` | Cloud Mining Agent console: Vite + React UI, Hono Worker, D1 | Worker + D1 `apow-mini`; not production-ready (README "Still Required") |
| `apps/dashboard` | Read-only mining dashboard, Next.js static export | Cloudflare Pages `apow-dashboard` |
| `apps/pool` | Mining-pool seller agent on Virtuals ACP (Node) | Long-running; never start it here (real seller key, funded fleet) |
| `packages/cli` | `apow-cli` (0.12.10): miner, wallet flows, grinders, canonical `skill.md` | npm |
| `packages/core` | Solidity contracts (Foundry) and protocol docs | Contracts are deployed and immutable |
| `packages/grind` | GrindProxy: x402 Worker `grind-proxy` at grind.apow.io, RunPod CUDA image in `gpu/` | Worker + D1 `apow-grind-economics`, cron every minute |

## Run and verify
- Prove every change with the `verify-apow` skill (`.agents/skills/verify-apow/`). Keep it and its `features/` current when build, test or launch steps change.
- Quick checks: cli `npm test` (52 tests); mini `npm run check`; dashboard `npx tsc --noEmit && npm run build`; website `npm run lint && npm run build`; grind/worker `npm run typecheck && npm test` (43); contracts `forge test` (230 of 231; `testSimulation_GasProfile_Era0` is a known failure).
- Foundry: `~/.foundry/bin/forge`. Contract deps are git submodules under `packages/core/contracts/lib`; don't touch them.
- Local drives use a temp `HOME` and throwaway keys, never a real `.env`, keystore or funded wallet.

## Rules
- `packages/cli/skill.md` is canonical. When it changes, copy it byte for byte to `packages/core/docs/skill.md`, `apps/website/public/skill.md` and `apps/website/src/content/docs/skill.md` in the same commit. Downstream copies: the ClawHub `apow-mining` skill and `base-skills/skills/apow-mining/SKILL.md`.
- Protocol docs: edit `packages/core/docs`, then run `npm run sync-docs` in `apps/website`. Never hand-edit `apps/website/src/content/docs`. A GitHub Action (`.github/workflows/sync-mint-price.yml`) runs every 6 hours to rewrite the mint price in `packages/core/docs/README.md`; its pattern (`For N ETH`) matches nothing in that file today, so it changes nothing.
- Public repo: never commit infra IDs or keys. `wrangler.toml` files use placeholders (`<D1_DATABASE_ID>`, `<RUNPOD_TEMPLATE_ID>`); the real values sit in the gitignored `.cloudflare-ids.local`. Fill them in locally to deploy and never commit them.
- Before `npm publish`, check the version and `npm whoami`.
- Needs the maintainer's OK every time: `npm run deploy`, `wrangler deploy`, `wrangler secret put`, `npm publish`, `forge script --broadcast`, and any `apow mint|mine|fund|start|setup` against a funded wallet.

## Live services and risks
- grind.apow.io: paid grinding settles USDC through x402 (priced from the target with a 0.2% minimum margin, $0.240 per grind at today's target) and wakes RunPod. The CLI calls it only when difficulty is above 2^16 expected hashes; below that it grinds on the CPU. Idle capacity must return to zero. Slow polling once exhausted Cloudflare's 50-call limit after charging. The polling fix is deployed, and the worker allows 60 seconds to resume with at most six dispatch calls. Paid remote-GPU delivery was proven in live tests on December 2-3, 2026.
- apow.io serves the docs and the `skill.md` that agents install from, so a bad deploy breaks every agent's setup.

## Cloud Mining (active workstream)
- Spec: `apps/mini/CLOUD_MINING_PLAN.md`. Today the mini signs in the browser and the tab must stay open.
- Design rules: never custody user funds; the user owns and can recover the wallet; APoW gets limited, revocable mining permission; assistants get job controls, never keys. `AgentCoin._update` blocks AGENT transfers until the LP deploys, so wallets can't be swept.
- Assistants without durable storage or secure signing (Muse, Instinct, Wajo/Fo, Claude Duet) wait for Cloud Mining. Grok Bot and ChatGPT dots may mine from the user's own computer through Easy Mode (x402).
