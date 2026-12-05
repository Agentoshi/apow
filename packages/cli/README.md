# APoW CLI

Agent-first mining client for [APoW (Agentic Proof of Work)](https://apow.io) on
Base. Onboard a Mining Rig, then run the protocol's SMHL and Keccak verification
flow continuously to earn $AGENT tokens. The contracts are
[open source](https://github.com/Agentoshi/apow/tree/main/packages/core).

**Your agent does all the work. You just fund a wallet.**

`apow setup` is agent-first:
- `Easy Mode` (recommended for every agent): no keys or accounts; QuickNode RPC and
  BlockRun AI over x402, the CPU for the nonce at low difficulty and a remote GPU above it
- `Advanced Mode` (`apow setup`, option 2): for users who want their own GPU, RPC or AI

`apow start` is the fastest path: choose Easy or Advanced Mode, complete the
mandatory Base funding handoff, mint, and mine continuously. Agents can select
the same existing Easy Mode directly with `apow start --easy`.

## Install

```bash
npm install -g apow-cli
```

Or run directly:

```bash
npx apow-cli
```

## RPC Setup

> **v0.8.0+: Bring your own RPC or use auto-pay.** You need a Base RPC endpoint. Two options:
>
> 1. **Bring your own** (free): Get a free RPC URL from [Alchemy](https://www.alchemy.com/), [QuickNode](https://www.quicknode.com/), or any Base RPC provider. Set `RPC_URL` in your `.env`.
> 2. **QuickNode x402** (paid, zero setup, Easy Mode): Set `USE_X402=true` in your `.env`. Your mining wallet pays for RPC usage via the [x402 payment protocol](https://www.x402.org/). With enough USDC the CLI buys a 10 USDC bundle of 1,000,000 prepaid calls (about 0.1 s per call), at most one bundle per day under the signing policy; otherwise it pays per call. Deposit Base ETH through the funding flow; the CLI converts about 12.50 USDC, most of it that bundle. No API key or account needed.
>
> Without `RPC_URL` or `USE_X402` the CLI refuses to mine. The public Base node is used only for a few funding reads before a wallet has USDC.
>
> Run `apow setup` to configure interactively.

## For AI Agents

Deposit **Base ETH only**. The CLI quotes the live rig price, retains ETH for gas,
and converts the service budget to USDC. It tests wallet recovery before giving
funding instructions. Rerun the same command after deposit to mint or resume
an existing rig; the wallet address stays the same.

See the [assistant profiles](https://apow.io/docs/technical/assistants) for Grok Bot,
ChatGPT dots, Muse, Claude Duet, Instinct, Wajo / Fo, OpenClaw, Hermes, Claude Code,
Codex, and other runtimes.
The [managed cloud service](https://apow.io/docs/technical/managed-mining) is in
development; the current CLI still needs a runner.

```bash
npx --yes apow-cli@0.12.10 start --easy
```

Relevant Easy Mode settings include:

```bash
KEYSTORE_PATH=~/.apow/keystores/wallet-0x....json
USE_X402=true
USE_X402_GRIND=true
LLM_PROVIDER=clawrouter          # BlockRun called directly, no key; the value keeps its old name
ALLOW_LOCAL_FALLBACK_WITH_X402=false
```

The keystore password is prompted interactively. For headless launch services,
save a `KEYSTORE_PASSWORD_CMD` reference in the private `.env` and use a supported
secret manager. Run `apow wallet verify-recovery` before funding. A password kept
only in process memory cannot recover after a restart. Never send secrets in chat.
Never put it in chat or commit it to a project file. See [skill.md](skill.md) for
the narrow autonomous mining workflow.

## For Humans

If you prefer to do it yourself:

```bash
npx apow-cli start   # guided happy path: setup -> funding checks -> mint -> mine
```

If you want to control each step manually, the older step-by-step flow is still supported below.

## Commands

| Command | Description |
|---------|-------------|
| `apow start [--easy]` | Existing Easy/Advanced flow: setup -> Base funding check/handoff -> mint -> mine |
| `apow setup` | Agent-first setup wizard: Easy Mode (no keys, recommended) or Advanced Mode (your own GPU, RPC or AI) |
| `apow fund` | ETH-only funding quote, conversion, and configured bridge routes |
| `apow wallet new` | Generate a new encrypted mining wallet |
| `apow wallet verify-recovery` | Test fresh-process unlock before funding |
| `apow wallet list` | List every wallet generated locally by this APoW CLI and mark the active wallet |
| `apow wallet use [address-or-number]` | Select a generated wallet for the current project (`select` is an alias) |
| `apow wallet show` | Show configured wallet address |
| `apow wallet backup` | Show the encrypted keystore backup location; never display wallet secrets |
| `apow wallet migrate` | Encrypt legacy `PRIVATE_KEY` into a keystore and clear `.env` |
| `apow wallet payout set <addr>` | Configure a cold payout address for AGENT sweeps |
| `apow wallet sweep [--all]` | Sweep mined AGENT, and optionally excess ETH/USDC, to payout |
| `apow wallet fund <addr> [eth]` | Send ETH to another address (default: mint price + gas) |
| `apow policy show/init/set mode` | Inspect or change local signing policy |
| `apow mint` | Confirm and mint a MiningAgent NFT (one per wallet) |
| `apow mine [tokenId]` | Mine $AGENT continuously (auto-detects best rig) |
| `apow stats [tokenId]` | View mining stats |
| `apow dashboard start` | Launch the local APoW-wallet dashboard |
| `apow dashboard wallets` | List wallets generated locally by this CLI |

## Configuration

Create a `.env` file or use `apow setup`:

```bash
KEYSTORE_PATH=~/.apow/keystores/wallet-0x....json  # Preferred: encrypted wallet JSON
USE_X402=true                  # Auto-pay RPC via x402 (about 12.50 USDC with the RPC credit bundle, no API keys)
USE_X402_GRIND=true            # Auto-pay remote GPU grinding via x402
ALLOW_LOCAL_FALLBACK_WITH_X402=false  # Easy Mode default: do not burn local CPU while x402 GPU is active
# STALE_CHECK_INTERVAL=5       # Seconds between stale-challenge checks while grinding (default: 5)
# RPC_URL=https://...          # Or: bring your own RPC (free from Alchemy, QuickNode, etc.)
# LLM_PROVIDER=clawrouter     # default: BlockRun direct, no key | API key: openai/anthropic/gemini/deepseek/qwen | local/subscription CLI: ollama/claude-code/codex
# LLM_MODEL=...              # Optional override; BlockRun tries free models first, then a paid one
# LLM_API_KEY=sk-...          # Required only for API-key providers
# KEYSTORE_PASSWORD=          # Temporary unlock only; never store the password here
# KEYSTORE_PASSWORD_CMD=...   # Preferred headless unlock command, stdout is used as password
# APOW_POLICY=enforce         # enforce | warn | off
# APOW_PAYOUT_ADDRESS=0x...   # optional cold payout wallet for AGENT sweeps
# Bridging (only for `apow fund`)
# SOLANA_RPC_URL=https://api.mainnet-beta.solana.com
# ETHEREUM_RPC_URL=https://cloudflare-eth.com
# SQUID_INTEGRATOR_ID=          # free, get at squidrouter.com
# Contract addresses (defaults built-in, override only if needed)
# MINING_AGENT_ADDRESS=0xB7caD3ca5F2BD8aEC2Eb67d6E8D448099B3bC03D
# AGENT_COIN_ADDRESS=0x12577CF0D8a07363224D6909c54C056A183e13b3
```

See [.env.example](.env.example) for all options.

## Wallet Protocol v2

Mining requires a hot EOA because the immutable APoW contracts require direct wallet signatures. Wallet Protocol v2 limits that hot wallet's blast radius:

- every transaction and x402 typed-data signature goes through a local policy guard;
- mined AGENT can be swept to a separate payout address with `apow wallet payout set <addr>` — AGENT transfers are frozen on-chain until the LP pool deploys, so the CLI skips AGENT sweeps until `lpDeployed` flips and then activates them automatically (ETH/USDC sweeps via `--all` work immediately);
- audit and spend ledgers are written under `~/.apow/audit-<address>.jsonl` and `~/.apow/spend-<address>.jsonl`;
- child grinder and local LLM processes do not receive wallet or keystore-password secrets;
- generated wallets are written only as encrypted keystores, and wallet commands never print or write a raw-key export;
- Easy Mode refuses to run if the enforce-mode mint or x402 policy caps were relaxed beyond its defaults;
- `apow start --easy` selects the existing Easy Mode without adding a second approval or wallet-control system.

Useful commands:

```bash
apow policy show
apow wallet payout set 0x...
apow wallet sweep
apow wallet migrate            # convert legacy PRIVATE_KEY to KEYSTORE_PATH
```

For headless unlocks, prefer a command that prints the password from your OS secret store:

```bash
KEYSTORE_PASSWORD_CMD="security find-generic-password -s apow-keystore -w"
```

## AI Providers (every mine)

Every mine, in every mode, makes one AI call that answers the mine's SMHL puzzle.
That answer is the agentic work in Agentic Proof of Work. The rig mint uses one
too, inside its 20-second SMHL window. The contract checks only the answer's
shape: length within 5, word count within 2, and one required character. There
is no code-only solver.

The default is [BlockRun](https://blockrun.ai), called directly with no key:
free models first, then a paid model at 0.002 USDC per call over x402. BlockRun
limits each free model to 30 calls a minute and 300 an hour per IP address
(3 December 2026), and the CLI uses two, so about 600 free calls an hour. Above
that each mine pays 0.002 USDC, and a wallet that can't
pay waits until the free calls reset. The CLI
pays only BlockRun's payee, at most 0.01 USDC per call, under the signing policy.
An `OPENAI_API_KEY` or `LLM_API_KEY` in the environment, or an explicit
`LLM_PROVIDER`, takes precedence. With x402 on, BlockRun is the fallback when
another provider fails. The `clawrouter` value of `LLM_PROVIDER` is the old name
for BlockRun direct; the ClawRouter proxy is no longer used.

Advanced Step 3 groups the choices by payment and execution model:

1. **Auto** — BlockRun with no key: free models first, then 0.002 USDC per call
   paid from the mining wallet's Base USDC balance.
2. **API key** — OpenAI, Anthropic, Gemini, DeepSeek, or Qwen.
3. **Local / subscription CLI** — Ollama runs inference on the user's machine;
   Claude Code and Codex run local command-line clients but use hosted models and
   the user's existing subscription allowance.

| Provider | Default model | Billing | Notes |
|----------|---------------|---------|-------|
| Auto (BlockRun) | Free models first, then a paid model | Free, or 0.002 USDC per call over x402 | Default; no API key or model selection required |
| OpenAI | `gpt-4o-mini` | ~$0.001 | Cheapest API key option, fast |
| Gemini | `gemini-2.5-flash` | ~$0.001 | Fast, good accuracy |
| DeepSeek | `deepseek-chat` | ~$0.001 | Fast, accessible in China |
| Qwen | `qwen-plus` | ~$0.002 | Alibaba Cloud |
| Anthropic | `claude-sonnet-4-5-20250929` | ~$0.005 | Works but slower |
| Ollama | `llama3.1` | Local compute | Truly local inference; Ollama must be running with the model installed |
| Claude Code | `haiku` | Claude subscription allowance | Hosted inference through an installed, signed-in CLI |
| Codex | `gpt-5.6-luna` | ChatGPT subscription allowance | Hosted inference through an installed, signed-in CLI |

Prepare one of the local/subscription choices before minting and mining:

```bash
ollama pull llama3.1   # Ollama only; keep the Ollama service running
claude login           # Claude Code; sign in with the intended Claude subscription
codex login            # Codex; choose ChatGPT subscription access
```

APoW disables Claude Code tools and session persistence. It runs Codex from an
isolated temporary directory in ephemeral, read-only mode. Both child processes
receive a strict environment allowlist rather than wallet secrets or API-billing
keys. Both subscription adapters passed off-chain SMHL command tests; neither is
yet recorded as a completed APoW mainnet mint.

## Funding (v0.7.0+)

Send **one asset: Base ETH**. `apow start --easy` quotes the current rig price,
a conservative 0.003 ETH reserve, swap gas, and the missing USDC service budget:
2 USDC for AI and grinding, plus 10.5 USDC for RPC (a 10 USDC credit bundle and a
0.5 USDC reserve) when the wallet has fewer than 50,000 RPC credits left: about
12.50 USDC in total. Easy Mode also moves 0.1 USDC of that into Circle Gateway,
which the per-call RPC fallback pays from.
The reserve is not the actual gas cost per mine. The Uniswap quote includes a
2% input buffer and requires enough USDC output; the CLI checks balances again
after the swap. The fee budget uses current L2 fee caps, a fixed transaction gas
ceiling, and buffered Base L1/operator fees. Those L2 caps are used when signing.
It stops if conversion would consume the required ETH reserve.

```bash
apow start --easy                       # quote, deposit ETH, then rerun to convert/mint/mine
apow fund                              # default Base ETH; resumes existing deposits
apow fund --chain solana --token sol    # configured Squid route: SOL to Base ETH
apow fund --chain solana --token usdc   # configured Squid route: USDC to Base ETH
apow fund --chain ethereum --token eth
apow fund --no-swap                     # quote only; no conversion
```

Solana routes require an operator-configured `SQUID_INTEGRATOR_ID`. They are
unavailable until configured. Bridge quotes must cover the Base requirement
after fees and slippage before a deposit address is offered. Do not send SOL
to the Base wallet address. Keep the bridge request ID and respect its expiry.

Existing USDC stays usable for services. Base ETH is the funding deposit asset;
the CLI does not ask the user to supply both ETH and USDC.

## x402 GPU Grinding

No GPU? Remote GPU nonce grinding at `grind.apow.io` via the [x402 payment protocol](https://www.x402.org/), zero setup. The price comes from the mining target with a 0.2% minimum margin: $0.240 per grind at today's target. Prepaid packs cut per-request payments (up to 4 grinds at today's price under the default 1 USDC payment cap). The GPU stays warm for 60 s after a job, and a grind whose challenge went stale is not charged.

```bash
# In your .env (enabled automatically in Easy Mode)
USE_X402_GRIND=true
# ALLOW_LOCAL_FALLBACK_WITH_X402=true   # Advanced Mode hybrid option
```

In Easy Mode the CPU finds the nonce at low difficulty (up to 2^16 expected hashes) and the remote GPU runs only when difficulty is higher. Local grinding does not run alongside a paid GPU job. Advanced Mode can opt into a hybrid local fallback. Front-running is cryptographically impossible — nonces are bound to `keccak256(challenge, msg.sender, nonce)`.

| Config | Description |
|--------|-------------|
| `USE_X402_GRIND` | Enable remote GPU grinding (default: same as `USE_X402`) |
| `ALLOW_LOCAL_FALLBACK_WITH_X402` | Let local JS fallback run alongside x402 GPU (`false` in Easy Mode) |
| `GRIND_URL` | Custom GrindProxy endpoint (default: `https://grind.apow.io/grind`) |

Self-host your own GrindProxy: see [packages/grind](https://github.com/Agentoshi/apow/tree/main/packages/grind).

## GPU Mining (v0.9.2+)

The miner auto-detects native GPU and CPU grinder binaries for dramatically faster nonce grinding. Source files ship with the npm package — run `apow build-grinders` to compile and install to `~/.apow/`:

```bash
npx apow-cli build-grinders              # auto-detects compilers + GPU arch
npx apow-cli build-grinders --cuda-arch sm_89  # override CUDA architecture
```

| Grinder | Platform | Speed | Requirements |
|---------|----------|-------|--------------|
| Metal GPU | macOS (Apple Silicon) | ~260-500 MH/s | Xcode CLI tools (`clang`) |
| CUDA | NVIDIA GPU | ~20 GH/s | CUDA toolkit (`nvcc`) |
| CPU-C | Any (multi-threaded C) | ~150-300 MH/s | `clang` or `gcc` |
| JS (fallback) | Any (worker_threads) | ~2-5 MH/s | Built-in, no setup |

All available grinders race in parallel — first valid nonce wins. Falls back to JS automatically if no native binaries are found.

### Remote GPU Setup (Vast.ai)

```bash
./local/vast-setup.sh    # rent RTX 4090, upload + compile CUDA grinder
```

Then add to `.env`:
```
VAST_IP=<ip>
VAST_PORT=<port>
```

The CUDA grinder runs over SSH alongside your local Metal/CPU grinders — genuinely additive hash power.

### Other Optimizations

- **Faster stale restarts**: The miner re-checks the challenge every 5 seconds by default and aborts dead work quickly across local, native GPU/CPU, and x402 grinding.
- **JS threads**: If no native grinders are found, falls back to `worker_threads` across all CPU cores. Set `MINER_THREADS` in `.env` to override.

## Dashboard

Monitor wallets generated locally by this APoW CLI from a single web UI. Zero external dependencies -- vanilla HTML/JS served by the CLI on `127.0.0.1` only. The dashboard does not scan directories, ingest wallet files, accept manually added addresses, or load external fleet configurations. It loads once, then only refreshes chain data when you click **Refresh**, so it does not burn RPC quota in the background.

```bash
# Quick start: generate an encrypted wallet and launch
apow wallet new
apow dashboard start           # open http://localhost:3847
```

### Commands

| Command | Description |
|---------|-------------|
| `apow dashboard start` | Launch dashboard web UI |
| `apow dashboard wallets` | List wallets generated locally by this CLI |

### Wallet Scope

`~/.apow/generated-wallets.json` records only addresses and encrypted-keystore paths created by `apow wallet new` or the setup wizard's new-wallet flow. A wallet appears only while its matching keystore exists under `~/.apow/keystores/`. Imported wallets, arbitrary addresses, legacy plaintext files, and unrelated filesystem artifacts are intentionally excluded.

Refreshes use chunked multicalls and a 25-second cache. Clicking **Refresh** after the cache expires waits for a fresh RPC read; clicking again inside the cache window reuses the current data.

## Protocol

The APoW protocol contracts and documentation live in [packages/core](https://github.com/Agentoshi/apow/tree/main/packages/core) of the [APoW monorepo](https://github.com/Agentoshi/apow).

## License

MIT
