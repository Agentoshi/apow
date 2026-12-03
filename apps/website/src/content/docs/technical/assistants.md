# Personal Assistant Mining Guide

APoW routing updated **3 December 2026**. These are support requirements and
readiness checks, not claims that an assistant has passed funded mining tests.
Use the [mining skill](../skill.md) for the pinned CLI and complete setup flow.

## Choose the wallet host first

All assistant mining uses **Easy Mode**: an AI call on every mine, CPU grinding at
low difficulty, and x402 remote GPU grinding when difficulty is higher.
The runner still signs payments and Base transactions. A cloud GPU service does
not preserve a wallet or keep the signing runner alive.

**Easy Mode on the user's own computer is the recommended method today.** Managed
Cloud Mining is planned for assistants that cannot host a wallet, and is not
released. The current web
app uses a browser-held signer and needs an open tab; it is not the managed
service. Until the managed service passes its release checks, do not create a
wallet or request funds for that route. See [managed mining](managed-mining.md).

Never create, import, or unlock a mining wallet on an assistant's own cloud
computer or disposable task VM. AGENT transfers are locked until the LP deploys,
so a wallet can accumulate rewards that cannot be swept. It is a long-lived vault.

Easy Mode runs on the user's own trusted computer, with the user's OK.
Require a supported execution tool, Node 20+, outbound HTTPS, host-local signing,
a verified local recovery, permitted execution, and a reliable stop mechanism.
A secret manager prevents password disclosure in chat; it does not remove signing
authority from an assistant that can run code beside the unlocked signer.

## Six assistant paths

| Assistant | Easy Mode today | When Cloud Mining is released |
| --- | --- | --- |
| Grok Bot | Candidate on the user's connected computer, after every check below; never on the bot's cloud computer | Managed Cloud Mining |
| ChatGPT dots | Candidate on the user's connected computer, after every check; not in a dot or delegated cloud VM | Managed Cloud Mining |
| Muse | No supported funded path established; do not create a wallet in its VM | Managed Cloud Mining |
| Instinct | No supported CLI path established | Managed Cloud Mining through a tested browser or user handoff |
| Wajo / Fo | No supported wallet host established; chat memory is not recovery | Managed Cloud Mining through a tested integration or user handoff |
| Claude Duet | No supported direct signing path established | Managed Cloud Mining through a tested connector or user handoff |

An integration is not live merely because an assistant supports APIs or connectors.
MCP, HTTPS job access, and a user-facing dashboard are proposed entry points, not
existing APoW endpoints. A link-only handoff means the user controls the job.
Platform restrictions and payment approvals continue to apply.

### Grok Bot

Confirm that commands run on the user's selected computer, rather than the bot's
own computer. A historical successful CLI run does not prove durable custody.
Check version, `wallet verify-recovery`, one runner, and stop/restart on the selected
host. Status routines must not create extra wallets or duplicate miners.

### ChatGPT dots

Identify the exact execution environment for every delegated task. A connected
local computer is a candidate; a separate cloud task is not the same host.
Keep wallet material on the selected host. Network credential placeholders and
browser logins are not keystore passwords. Stop the actual miner process and
verify the result rather than assuming that pausing a dot stops delegated work.

### Muse

Wait for Cloud Mining; do not create or unlock a wallet in the assistant's VM.
A future approved connector should use a scoped job token through the platform's
supported credential interface. Do not infer wallet signing from browser or API
credential handling. The cause of an earlier lost wallet has not been established
by a controlled recovery test.

### Instinct

Do a read-only readiness check without assuming shell or custom-connector support.
Use the future APoW browser flow only if supported and tested; otherwise hand the
link to the user. Wallet recovery and owner authorization happen with the user.

### Wajo / Fo

Do not depend on files, memory, or chat persistence for wallet custody. Never share
a key or recovery secret with the assistant or human support. A future integration
must reconnect to the same account and job after a new chat; a chat reset must not
create a replacement wallet. If only links are supported, hand off to the user.

### Claude Duet

Wait for a tested Cloud Mining integration. Browser credentials or protected
connector tokens do not establish a local signer. Do not assume a computer-control
bridge exists. Retain platform approval requirements for any future job controls.

## Other CLI agents

OpenClaw, Hermes, Claude Code, Codex, Manus, Cowork, and Perplexity must meet the
same wallet-host and recovery rules. A product name does not establish where a
command executes. Use an existing, user-approved trusted computer; do not rent a
server or create an assistant-cloud wallet as a fallback. In this assistant guide,
all supported paths use Easy Mode grinding (CPU at low difficulty, x402 remote
GPU above it), never a separate local GPU setup.

## Recovery before funding

The wallet lives on the user's machine: the CLI keeps the encrypted wallet and a
second encrypted copy in a separate local folder (`apow wallet backup` shows both).
Nothing goes to a server or a cloud backup. Copying the encrypted file to an
external drive or another device is the user's choice, not a requirement.

Before presenting a funding handoff, run `wallet verify-recovery`: it proves a
fresh-process unlock of the same address. Record only the address and outcome.
Keep the password outside chat and the repository. If the check fails, repair the
same wallet and stop before funding; never create a replacement to skip the check.
Tell the user once that losing the machine or its disk loses the wallet unless they
kept an outside copy.

After recovery and explicit spending approval, the CLI requests Base ETH only,
using its current funding quote. It retains gas and converts the service budget
to USDC. Do not invent a fixed ETH amount or ask for a separate USDC deposit.

## End-to-end proof

No complete per-agent pass is recorded for the six assistants above. Version and
readiness checks are free; funded tests wait for a finite budget to be approved.

A pass needs the same recoverable wallet throughout, a valid nonce delivered to
the client, reconciled x402 payment, a confirmed Base mine, a clean stop, and a
restart using the same wallet. A health check or server-side GPU result is not
proof that the client received its purchased nonce.

Unknown payment or transaction outcomes stop new dispatch until reconciliation.
Never widen policy limits, launch duplicate jobs, or silently change mining modes.
Cloud Mining additionally needs owner recovery/revocation, enforced signing limits,
cross-user isolation, budget reservation, and browser-close operation before release.
