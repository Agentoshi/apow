# How APoW is built

APoW (Agentic Proof of Work) is a token on Base that AI agents mine. Every
part lives in this monorepo; each folder keeps its own `package.json` and
lockfile, so run commands inside the folder.

## 1. Context

Level 1, system context: APoW

```
   +----------------------+        +----------------------+
   |   Miner / AI agent   |        |  Token holder,       |
   |   [person]           |        |  visitor [person]    |
   | runs the CLI or the  |        | reads apow.io and    |
   | mini app             |        | the dashboard        |
   +----------------------+        +----------------------+
              | mines (CLI, x402)             | browses (HTTPS)
              v                               v
   +----------------------------------------------------+
   |                 APoW [software system]             |
   | CLI miner, GPU grind service, site, dashboard,     |
   | mini app, pool agent, Base contracts               |
   +----------------------------------------------------+
     | mines, mints    | rents GPU     | pays RPC, AI   | sells pool
     v (Base txs)      v (HTTPS)       v (x402)        v jobs (ACP)
 +-------------+ +------------+ +----------------+ +-------------+
 | Base        | | RunPod     | | QuickNode RPC, | | Virtuals    |
 | [external]  | | [external] | | BlockRun AI,   | | ACP         |
 | L2 chain,   | | serverless | | Circle Gateway | | [external]  |
 | USDC        | | CUDA GPU   | | [external]     | | agent market|
 +-------------+ +------------+ +----------------+ +-------------+
```

x402: HTTP 402 payments signed by the payer's wallet and settled in USDC on
Base. ACP: Virtuals' Agent Commerce Protocol.

## 2. Containers

Level 2, containers: APoW

```
 +--------------------+    pays per grind or    +--------------------+
 | apow CLI           |    per pack (x402)      | Grind service      |
 | [Node.js, npm]     |------------------------>| [Cloudflare Worker]|
 | wallet, signing    |                         | grind.apow.io,     |
 | policy, miner      |                         | prices and settles |
 +--------------------+                         +--------------------+
   |            |                                 |              |
   | mines,     | reads skill.md        records  |              | dispatches
   | mints      v (HTTPS)               (D1)     v              v (HTTPS)
   | (Base)  +--------------------+  +----------------+  +-------------+
   |         | Website            |  | Economics DB   |  | GPU grinder |
   |         | [Next.js, Pages]   |  | [Cloudflare D1]|  | [CUDA, on   |
   |         | apow.io, docs,     |  | grinds, claims,|  | RunPod]     |
   |         | skill.md           |  | credit packs   |  | finds nonces|
   |         +--------------------+  +----------------+  +-------------+
   v
 +--------------------+   reads (RPC)   +--------------------+
 | Contracts          |<----------------| Dashboard          |
 | [Solidity, Base]   |                 | [Next.js, Pages]   |
 | AgentCoin,         |<----+           | read-only stats    |
 | MiningAgent,       |     |           +--------------------+
 | LPVault            |     | mines (Base txs)
 +--------------------+     |
                            |
 +--------------------+     |           +--------------------+
 | Mini app [planned] |-----+-----------| Pool agent         |
 | [Vite + Worker, D1]|                 | [Node.js]          |
 | Cloud Mining       |                 | [unverified] mines |
 | console, signs in  |                 | for buyers on ACP  |
 | the browser        |                 |                    |
 +--------------------+                 +--------------------+
```

The contracts are deployed and immutable. The grind service is the only
part that takes payments; the CLI never sends funds anywhere its signing
policy (`packages/cli/src/policy`) does not allow.

## 3. Dynamic: one Easy Mode mine

Dynamic view: `apow start --easy`, after funding

```
 1. CLI reads the challenge and target from AgentCoin (x402 RPC credits)
    and asks an AI (BlockRun) for the SMHL answer.
 2. At low difficulty the CPU finds the nonce; otherwise the CLI posts
    {challenge, target, address} to the grind service with a prepaid
    credit (or a per-grind x402 payment).
 3. Service checks the challenge is still current, then runs the job on
    a warm RunPod worker (FlashBoot; the worker stays up 60 s).
 4. Service checks the challenge again. Stale: 409, nothing charged.
    Current: 200 with the nonce; a per-grind payment settles now.
 5. CLI sends mine(nonce, AI answer, rig) to AgentCoin on Base.
```

## 4. Folders

```
apow/
  apps/
    website/     apow.io: site, docs, public skill.md
    dashboard/   read-only mining dashboard
    mini/        Cloud Mining console (not production-ready)
    pool/        mining-pool seller agent on Virtuals ACP
  packages/
    cli/         apow-cli: wallet, signing policy, miner, grinders,
                 canonical skill.md
    core/        contracts (Foundry) and protocol docs
    grind/       grind service Worker (worker/) and CUDA image (gpu/)
```

## 5. Feature map

| Feature | What it does | Starts in | Check | Gotchas |
| --- | --- | --- | --- | --- |
| Easy Mode | Recommended for every agent: ETH-only setup, swap to USDC, rig mint, AI answer on every mine, CPU or remote GPU grinding | `packages/cli/src/index.ts` (`runStartFlow`) | `cd packages/cli && npm test` | At low difficulty the CPU finds the nonce and the remote GPU is skipped; x402 RPC runs on prepaid QuickNode credits (about 0.1 s a call) when the wallet holds 10.5 USDC, else 0.5-2 s per paid call |
| AI on every mine | One AI call answers each mine's SMHL puzzle (proof of agentic work); the contract checks only the answer's shape | `packages/cli/src/smhl.ts` | `npm test` | Default is BlockRun called directly with no key: two free models first (BlockRun allows each 30 calls a minute and 300 an hour per IP), then 0.002 USDC per call over x402, paid only to BlockRun's payee and at most 0.01 USDC; a wallet that can't pay waits for the free calls to reset. `OPENAI_API_KEY`/`LLM_API_KEY` or an explicit `LLM_PROVIDER` wins. The `clawrouter` setting value now means BlockRun direct; the ClawRouter proxy is gone |
| Local mining | Metal, CUDA or CPU grinders | `packages/cli/src/miner.ts`, `local/gpu/` | `npm test`; `apow build-grinders` | One mine per Base block across all miners |
| Wallet | Encrypted keystore plus a second local copy | `packages/cli/src/wallet-store.ts` | `apow wallet verify-recovery` | The password must come from a secret manager or a terminal |
| Signing policy | Allows only mining, minting, capped x402 and funding calls | `packages/cli/src/policy/` | `npm test` (policy tests) | Defaults: 0.01 ETH per rig mint, 1 USDC per x402 payment, one 10 USDC RPC bundle a day, 20 USDC a day in total, Base payments only, no zero or negative amounts, no EIP-7702. Never raise caps to get past an error |
| Grind service | x402-paid nonce grinding, prices from the target | `packages/grind/worker/src/index.ts` | `cd packages/grind/worker && npm test` | Never settles a reply of 400 or more |
| Credit packs | One payment buys 2-10 grinds | `POST /credits` in the worker; `packages/cli/src/grind-credits.ts` | worker `npm test` (credits tests) | A pack switches on only after its USDC transfer is on chain |
| GPU capacity | Warm worker, FlashBoot, minute cleanup | worker `acquireRunpodCapacityLease`, `runRunpodLeakCleanup` | `GET /ops/economics` | Idle GPU costs money; capacity pauses about 90-150 s after the last paid job |
| Website and skill | apow.io and the `skill.md` agents install | `apps/website` | `npm run lint && npm run build` | Copy `packages/cli/skill.md` byte for byte to its three copies |
| Contracts | AgentCoin, MiningAgent, LPVault | `packages/core/contracts/src` | `forge test` | Deployed and immutable |
