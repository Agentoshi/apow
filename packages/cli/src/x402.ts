import { custom, encodeFunctionData, parseAbi, type Transport } from "viem";
import type { QuicknodeX402Client } from "@quicknode/x402";
import type { LocalAccount } from "viem/accounts";

import { GATEWAY_MIN_USDC, getGatewayBalanceUsdc } from "./gateway";
import { QUICKNODE_X402_PAYEE, RPC_CREDIT_BUNDLE_USDC, USDC_ADDRESS } from "./policy/decode";
import { loadPolicy, PolicyDeniedError } from "./policy/policy";
import { paymentsToday, spentTodayUsdc } from "./policy/spend-ledger";

// @quicknode/x402 also rejects an internal promise when the signing policy refuses a payment.
// The refusal is already handled where the call was made; don't let it end the miner.
let _policyRejectionGuard = false;
function guardPolicyRejections(): void {
  if (_policyRejectionGuard) return;
  _policyRejectionGuard = true;
  process.on("unhandledRejection", (reason) => {
    if (reason instanceof PolicyDeniedError) return;
    throw reason;
  });
}

const QUICKNODE_BASE = "https://x402.quicknode.com";
const BASE_MAINNET = "eip155:8453";
const X402_RPC_TIMEOUT_MS = 10_000;

type Model = "credit-drawdown" | "nanopayment" | "pay-per-request";
type PerCallModel = Exclude<Model, "credit-drawdown">;
const _clients: Partial<Record<Model, QuicknodeX402Client>> = {};
let _gatewayOk = false;
let _gatewayCheckedAt = 0;
let _nanoPausedUntil = 0;
let _creditsOk = false;
let _creditsCheckedAt = 0;
let _creditsPausedUntil = 0;
let _lastModel: Model | null = null;
const MODEL_RECHECK_MS = 5 * 60_000;
/** QuickNode's nanopayment settlement rejects bursts; fall back to per-call payment for a while. */
const NANO_PAUSE_MS = 30_000;
/** After a failed credit purchase, stay on per-call payment for this long before trying again. */
const CREDITS_PAUSE_MS = 30 * 60_000;
/** Buy a credit bundle only when the wallet keeps this much USDC beyond it. */
const CREDIT_BUY_RESERVE_USDC = 0.5;
const ERC20_BALANCE = parseAbi(["function balanceOf(address) view returns (uint256)"]);

async function clientFor(account: LocalAccount, model: Model): Promise<QuicknodeX402Client> {
  const existing = _clients[model];
  if (existing && !existing.isTokenExpired()) return existing;
  const { createQuicknodeX402Client } = await import("@quicknode/x402");
  const created = await createQuicknodeX402Client({
    baseUrl: QUICKNODE_BASE,
    network: BASE_MAINNET,
    evmSigner: account,
    paymentModel: model,
    ...(model === "credit-drawdown"
      ? {
          // Sign-In with Ethereum opens the credit session; the signing policy allows only this login.
          siwxSigner: { account: { address: account.address }, signMessage: ({ message }: { message: string }) => account.signMessage({ message }) },
          preAuth: true,
        }
      : {}),
  });
  _clients[model] = created;
  return created;
}

function post(client: QuicknodeX402Client, body: string): Promise<Response> {
  return client.fetch(`${QUICKNODE_BASE}/base-mainnet`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(X402_RPC_TIMEOUT_MS),
  });
}

/** Nanopayments ($0.0001, batched by Circle) when the Gateway deposit covers them; else $0.001 per call. */
async function perCallModel(account: LocalAccount): Promise<PerCallModel> {
  const now = Date.now();
  if (now - _gatewayCheckedAt > MODEL_RECHECK_MS) {
    const balance = await getGatewayBalanceUsdc(account.address);
    _gatewayOk = balance !== null && balance >= GATEWAY_MIN_USDC;
    _gatewayCheckedAt = now;
  }
  return _gatewayOk && now >= _nanoPausedUntil ? "nanopayment" : "pay-per-request";
}

async function perCallRpc(account: LocalAccount, body: string): Promise<Response> {
  const model = await perCallModel(account);
  _lastModel = model;
  const response = await post(await clientFor(account, model), body);
  if (response.status === 402 && model === "nanopayment") {
    // A rejected nanopayment was not settled; retry once paying per call.
    _nanoPausedUntil = Date.now() + NANO_PAUSE_MS;
    _lastModel = "pay-per-request";
    return post(await clientFor(account, "pay-per-request"), body);
  }
  return response;
}

async function walletUsdc(account: LocalAccount): Promise<number | null> {
  const data = encodeFunctionData({ abi: ERC20_BALANCE, functionName: "balanceOf", args: [account.address] });
  const response = await perCallRpc(account, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: USDC_ADDRESS, data }, "latest"] }));
  if (!response.ok) return null;
  const result = ((await response.json()) as { result?: string }).result;
  return result ? Number(BigInt(result)) / 1_000_000 : null;
}

/**
 * Prepaid credits: one 10 USDC payment buys 1,000,000 calls, and each call then answers in about
 * 0.1 s with no payment of its own. Used when credits remain, or when the wallet can buy a bundle.
 */
async function creditsReady(account: LocalAccount): Promise<boolean> {
  const now = Date.now();
  if (now < _creditsPausedUntil) return false;
  if (now - _creditsCheckedAt < MODEL_RECHECK_MS) return _creditsOk;
  _creditsCheckedAt = now;
  try {
    if (((await rpcCreditsLeft(account)) ?? 0) > 0) return (_creditsOk = true);
    // Buying needs room in today's budget, and at most one bundle a day.
    const policy = loadPolicy();
    if (spentTodayUsdc(account.address) + RPC_CREDIT_BUNDLE_USDC > policy.x402.dailyUsdc) return (_creditsOk = false);
    if (paymentsToday(account.address, QUICKNODE_X402_PAYEE, policy.x402.maxPerRequestUsdc) > 0) return (_creditsOk = false);
    const usdc = await walletUsdc(account);
    return (_creditsOk = usdc !== null && usdc >= RPC_CREDIT_BUNDLE_USDC + CREDIT_BUY_RESERVE_USDC);
  } catch {
    return (_creditsOk = false);
  }
}

/** RPC credits left for this wallet, or null when QuickNode can't be asked. Signing in costs nothing. */
export async function rpcCreditsLeft(account: LocalAccount): Promise<number | null> {
  try {
    const client = await clientFor(account, "credit-drawdown");
    const info = await fetch(`${QUICKNODE_BASE}/credits`, {
      headers: { Authorization: `Bearer ${client.getToken()}` },
      signal: AbortSignal.timeout(X402_RPC_TIMEOUT_MS),
    }).then((r) => (r.ok ? (r.json() as Promise<{ credits?: number }>) : null));
    return typeof info?.credits === "number" ? info.credits : null;
  } catch {
    return null;
  }
}

async function paidRpc(account: LocalAccount, body: string): Promise<Response> {
  if (await creditsReady(account)) {
    _lastModel = "credit-drawdown";
    try {
      const response = await post(await clientFor(account, "credit-drawdown"), body);
      if (response.status !== 402) return response;
    } catch {
      // Sign-in or credit purchase failed; pay per call below.
    }
    _creditsOk = false;
    _creditsPausedUntil = Date.now() + CREDITS_PAUSE_MS;
  }
  return perCallRpc(account, body);
}

export function createX402Transport(account: LocalAccount): Transport {
  guardPolicyRejections();
  return custom({
    async request({ method, params }) {
      const response = await paidRpc(account, JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }));

      if (response.status === 402) {
        throw new Error("x402 payment failed — insufficient USDC balance on Base");
      }
      if (!response.ok) {
        throw new Error(`QuickNode x402 HTTP ${response.status}: ${response.statusText}`);
      }

      const data = (await response.json()) as {
        result?: unknown;
        error?: { message: string } | string;
      };
      if (data.error) {
        const msg = typeof data.error === "string" ? data.error : data.error.message;
        throw new Error(msg);
      }
      return data.result;
    },
  });
}

export function resetX402(): void {
  delete _clients.nanopayment;
  delete _clients["pay-per-request"];
  delete _clients["credit-drawdown"];
  _creditsCheckedAt = 0;
  _creditsPausedUntil = 0;
  _creditsOk = false;
  _gatewayCheckedAt = 0;
  _nanoPausedUntil = 0;
  _lastModel = null;
}
