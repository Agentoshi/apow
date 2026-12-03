---
name: apow-mining
description: Mine AGENT on Base with the official APoW CLI from any AI agent that can run commands. Easy Mode is the default for every agent; one encrypted local wallet, one Base ETH deposit, an AI answer on every mine.
allowed-tools: Bash(npx --yes apow-cli@0.12.6 --version) Bash(npx --yes apow-cli@0.12.6 start --easy) Bash(npx --yes apow-cli@0.12.6 wallet verify-recovery)
metadata:
  openclaw:
    requires:
      anyBins:
        - npx
---

# APoW Mining

Mine AGENT on Base with the official CLI. The same steps work in any agent that
can run shell commands and keep files, such as Claude Code, Codex, OpenClaw or
Hermes, on the user's laptop or another computer they control.

## What the agent needs

- Node 20 or newer, outbound HTTPS, and files that survive a restart.
- Permission from its host to run a long process and sign transactions.

If it can't run commands or keep files, say so and stop. Don't work around a
platform rule to make mining run.

## The wallet stays on this machine

The CLI creates one encrypted wallet on the machine it runs on and keeps two
encrypted copies there, in separate folders (`apow wallet backup` shows both).
Nothing goes to a server, a cloud backup or this chat. The user may also copy the
encrypted file to an external drive or another device; that is their choice.

- Never ask for, print or store a private key, password or recovery phrase in chat.
- The password comes from the machine's secret manager (`KEYSTORE_PASSWORD_CMD`)
  or the user types it in a terminal.
- Mined AGENT can't be transferred until the protocol's LP deploys, so this wallet
  holds its rewards for a long time. Losing the machine, or its disk, loses them
  unless the user kept an outside copy. Tell the user this once.

## Start

Use Easy Mode unless the user asks to run their own GPU, RPC or AI. Explain
once, with the real numbers the CLI prints: one wallet, one rig mint, part of
the ETH swapped to USDC (about 12.50 USDC, most of it a 10 USDC bundle of 1M
fast RPC calls), then continuous mining until stopped. Get the user's OK, then:

```bash
npx --yes apow-cli@0.12.6 start --easy
```

Every mine starts with an AI call that answers the mine's SMHL puzzle: that
answer is the agentic work in Agentic Proof of Work. Easy Mode needs no keys or
accounts. The AI comes from BlockRun (free models first, 0.002 USDC per call over
x402 when they fail), RPC from QuickNode over x402, and the nonce from the
agent's CPU while difficulty is low or APoW's remote GPUs, paid per job over
x402, when it is high. The first run creates the wallet and asks for **one Base
ETH deposit**, printing the address and amount. Before the user sends it,
check the wallet unlocks from scratch:

```bash
npx --yes apow-cli@0.12.6 wallet verify-recovery
```

After the deposit, run `start --easy` again: it swaps what it needs, mints a rig
(or finds the existing one) and starts mining.

## While it runs

- One runner per wallet. Never start a second miner from a status check.
- Report only what happened: wallet verified, awaiting ETH, funded, rig minted,
  runner active, first mine with its Base transaction hash. Never invent yields.
- Keep the signing policy in enforce mode. Defaults: 0.01 ETH per rig mint,
  1 USDC per x402 payment, one 10 USDC RPC credit bundle per day, 20 USDC per
  day in total. Never raise a cap to get past an error.

## When something fails

- Locked wallet: fix the unlock. Never make a replacement wallet.
- No funds: show the same deposit address and amount again.
- Policy refused a transaction: stop and report what was refused.
- Slow first grind: the GPU may be waking up; the CLI waits up to 330 s. Don't
  send a second paid request.
- Unclear payment or transaction: stop and check before resuming.
- User says stop: stop the process and report anything still in flight.
