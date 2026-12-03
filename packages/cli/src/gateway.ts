/**
 * Circle Gateway deposit for Easy Mode's x402 RPC. With a small USDC balance in Gateway, each
 * QuickNode call costs $0.0001 and is settled in batches by Circle, instead of $0.001 and an
 * on-chain USDC transfer per call. The deposit stays the user's: Gateway is a non-custodial
 * contract and the balance can be withdrawn through Circle.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, parseAbi, type Address } from "viem";

import { ensureApowDir } from "./policy/paths";

import { CIRCLE_GATEWAY_WALLET, USDC_ADDRESS } from "./policy/decode";

const GATEWAY_API = "https://gateway-api.circle.com/v1";
const BASE_GATEWAY_DOMAIN = 6;

/** Below this the RPC falls back to paying per call; above it the RPC uses nanopayments. */
export const GATEWAY_MIN_USDC = 0.005;
/** One top-up: about 1,000 RPC calls. */
export const GATEWAY_TOPUP_USDC = 0.1;

const ERC20 = parseAbi(["function approve(address spender, uint256 value) returns (bool)", "function allowance(address owner, address spender) view returns (uint256)"]);
const GATEWAY = parseAbi(["function deposit(address token, uint256 value)"]);

export async function getGatewayBalanceUsdc(depositor: Address, fetchImpl: typeof fetch = fetch): Promise<number | null> {
  try {
    const response = await fetchImpl(`${GATEWAY_API}/balances`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "USDC", sources: [{ depositor, domain: BASE_GATEWAY_DOMAIN }] }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const data = await response.json() as { balances?: Array<{ balance?: string }> };
    const balance = Number(data.balances?.[0]?.balance ?? "0");
    return Number.isFinite(balance) ? balance : null;
  } catch {
    return null;
  }
}

/** The two transactions of a deposit, for the guarded wallet to sign under the funding policy. */
export function gatewayDepositCalls(amountUsdc: number): Array<{ to: Address; data: `0x${string}` }> {
  const value = BigInt(Math.round(amountUsdc * 1_000_000));
  return [
    { to: USDC_ADDRESS, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [CIRCLE_GATEWAY_WALLET, value] }) },
    { to: CIRCLE_GATEWAY_WALLET, data: encodeFunctionData({ abi: GATEWAY, functionName: "deposit", args: [USDC_ADDRESS, value] }) },
  ];
}

/** Circle credits a deposit only after Base finality, so a fresh deposit reads as 0 for a while. */
export const GATEWAY_TOPUP_COOLDOWN_MS = 2 * 60 * 60_000;

function depositLogPath(): string {
  return join(ensureApowDir(), "gateway-deposits.json");
}

export function lastGatewayDepositAt(address: string): number {
  const path = depositLogPath();
  if (!existsSync(path)) return 0;
  try {
    return Number((JSON.parse(readFileSync(path, "utf8")) as Record<string, number>)[address.toLowerCase()] ?? 0);
  } catch {
    return 0;
  }
}

export function recordGatewayDeposit(address: string, at = Date.now()): void {
  const path = depositLogPath();
  let all: Record<string, number> = {};
  try { if (existsSync(path)) all = JSON.parse(readFileSync(path, "utf8")) as Record<string, number>; } catch { all = {}; }
  all[address.toLowerCase()] = at;
  writeFileSync(path, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* best effort */ }
}
