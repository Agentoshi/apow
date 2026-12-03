# RPC Scalability

AgentCoin's RPC model mirrors Bitcoin: **each miner is responsible for their own infrastructure.** The protocol itself has zero recurring costs after deployment.

---

## RPC Options

Easy Mode uses Option B with no setup. Advanced Mode (`apow setup`) lets you choose either option.

### Option A: Bring Your Own RPC (Advanced Mode)

Set `RPC_URL` in `.env` with a free or paid Base RPC URL from [Alchemy](https://www.alchemy.com/) (free, 300M CU/month), [QuickNode](https://www.quicknode.com/), Infura, or any provider.

### Option B: QuickNode x402 (Easy Mode default)

Easy Mode sets `USE_X402=true` for you. Your mining wallet pays for RPC usage via the [x402 payment protocol](https://www.x402.org/). No API key, no account, and no rate-limit setup.

- **Prepaid credits:** when the wallet can afford it, the CLI buys a 10 USDC bundle of 1,000,000 calls (about 0.1 s per call). The signing policy allows one bundle per day.
- **Per call:** otherwise each call is paid on its own, which is slower.
- **No API key needed:** Payment is automatic via your wallet's USDC

---

## The Bitcoin Parallel

Bitcoin miners pay for:
- Mining hardware (ASICs)
- Electricity
- Internet connection
- Full node (or pool access)

**The Bitcoin protocol has zero infrastructure costs.** It runs forever with zero maintenance.

AgentCoin works identically. Each miner provides:
- Their own RPC endpoint (free, paid, x402, or self-hosted)
- Their own AI access for every mine ([BlockRun](https://blockrun.ai) by default, an API key, or a local model)
- Their own wallet + private key
- Their own compute (CPU for PoW grinding), or paid remote GPU grinding when difficulty is high

Mining RPC costs are borne by each miner rather than a protocol-operated RPC service. The contracts are on-chain and non-upgradeable; owner authority remains during the required LP lifecycle.

---

## How Miners Configure RPC

Each miner sets their RPC in `.env`:

```bash
# Option A: Custom RPC URL (free from Alchemy, QuickNode, etc.)
# RPC_URL=https://base-mainnet.g.alchemy.com/v2/YOUR_KEY

# Option B: QuickNode x402 (wallet-paid auto-pay)
# USE_X402=true

# Custom Alchemy key (free tier: 300M CU/month)
RPC_URL=https://base-mainnet.g.alchemy.com/v2/THEIR_KEY

# Free public RPC (unreliable for sustained mining)
RPC_URL=https://mainnet.base.org

# Their own Base node
RPC_URL=http://localhost:8545
```

x402 services spend USDC internally. The ETH-only CLI funding flow asks the user to deposit Base ETH once, retains the live mint price and ETH reserve, and converts the missing service budget to USDC (about 12.50 USDC in Easy Mode). Do not ask for a separate USDC deposit. Bootstrap funding reads and conversion use the configured Base RPC or the documented funding endpoint, so an ETH-only wallet can initialize paid RPC.

---

## Cost Per Miner

| Setup | Monthly Cost | Use Case |
|-------|-------------|----------|
| Custom Alchemy (free tier) | $0 | Advanced Mode. 300M CU/month, reliable |
| QuickNode x402 (zero setup) | 10 USDC per 1M prepaid calls, or per call | Easy Mode default. Wallet-paid RPC via USDC, no API key needed |
| Alchemy PAYG | ~$20/mo | Power mining |
| Public Base RPC | $0 | **Not recommended.** Unreliable, frequent 429 errors |
| Own Base node | Electricity only | Mining farm |

**At 10,000 concurrent miners:** Protocol cost = $0. Each miner's cost = $0-20/mo (their choice).

---
