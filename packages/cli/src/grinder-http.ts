/**
 * HTTP x402 nonce grinder — pay-per-grind GPU mining via GrindProxy.
 *
 * Sends {challenge, target, address} to a remote GPU endpoint (default:
 * grind.apow.io). Payment (dynamic USDC pricing based on GPU cost) is
 * handled automatically via x402 — the server returns 402, the client
 * signs a USDC authorization and retries. No accounts, no API keys.
 *
 * Front-running is cryptographically impossible: nonces are bound to
 * keccak256(challenge, msg.sender, nonce) — a nonce ground for address A
 * is useless for address B.
 */

import type { GrindResult } from "./grinder";
import { config } from "./config";
import { buyCredits, dropCredit, getStoredCredit, noteCreditUsed } from "./grind-credits";
import type { LocalAccount } from "viem/accounts";

const DEFAULT_GRIND_URL = "https://grind.apow.io/grind";
// The service allows 300 seconds including cold startup. Leave transport margin.
const GRIND_HTTP_TIMEOUT_MS = 330_000;

// Lazy singleton — created on first grind, reused across calls
let _fetchWithPayment: typeof fetch | null = null;

function resetPaymentFetch(): void {
  _fetchWithPayment = null;
}

function extractErrorDetail(body: string): string {
  if (!body) return "";
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
    if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
    if (body.trim() === "{}") return "";
  } catch {
    // plain text body
  }
  return body.trim();
}

async function getPaymentFetch(signer: LocalAccount): Promise<typeof fetch> {
  if (_fetchWithPayment) return _fetchWithPayment;

  const { x402Client, wrapFetchWithPayment } = await import("@x402/fetch");
  const { registerExactEvmScheme } = await import("@x402/evm/exact/client");

  const client = new x402Client();
  registerExactEvmScheme(client, { signer });

  _fetchWithPayment = wrapFetchWithPayment(fetch, client) as typeof fetch;
  return _fetchWithPayment;
}

export function isHttpGrinderConfigured(): boolean {
  return config.useX402Grind && !!config.privateKey;
}

export function getGrindUrl(): string {
  return config.grindUrl ?? DEFAULT_GRIND_URL;
}

/** The service refused before asking for payment, so nothing was charged and retrying is safe. */
export class GrindBusyError extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number, detail: string) {
    super(`Remote GPU busy, nothing charged; retrying in ${Math.round(retryAfterMs / 1000)}s${detail ? ` (${detail})` : ""}`);
    this.name = "GrindBusyError";
    this.retryAfterMs = retryAfterMs;
  }
}

/** The chain moved on while the GPU worked; the service refused to charge for the nonce. */
export class GrindStaleError extends Error {
  constructor() {
    super("Challenge changed during the remote grind; nothing charged");
    this.name = "GrindStaleError";
  }
}

/** True only for a 409 the service marks stale and uncharged, with no payment receipt. */
export function unchargedStale(status: number, headers: Headers, body: string): boolean {
  if (status !== 409) return false;
  if (headers.get("payment-response") || headers.get("x-payment-response")) return false;
  try {
    const parsed = JSON.parse(body) as { charged?: unknown; stale?: unknown };
    return parsed.charged === false && parsed.stale === true;
  } catch {
    return false;
  }
}

/** True only for a 503 the service marks uncharged, with no payment receipt on the response. */
export function uncharged503(status: number, headers: Headers, body: string): boolean {
  if (status !== 503) return false;
  if (headers.get("payment-response") || headers.get("x-payment-response")) return false;
  try {
    return (JSON.parse(body) as { charged?: unknown }).charged === false;
  } catch {
    return false;
  }
}

export async function grindNonceHttp(
  challengeNumber: `0x${string}`,
  target: bigint,
  minerAddress: `0x${string}`,
  grindUrl: string,
  signer: LocalAccount,
  signal?: AbortSignal,
): Promise<GrindResult> {
  const start = process.hrtime();
  const timeoutSignal = AbortSignal.timeout(GRIND_HTTP_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  const requestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      challenge: challengeNumber,
      target: target.toString(),
      address: minerAddress,
    }),
    signal: requestSignal,
  } satisfies RequestInit;

  let response: Response | null = null;
  let skipCredit = false;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const paidFetch = await getPaymentFetch(signer);
    // Prepaid credits first: no per-grind payment, so no settlement wait.
    let credit = skipCredit ? null : getStoredCredit(minerAddress, grindUrl);
    if (!credit && !skipCredit && attempt === 1) credit = await buyCredits(paidFetch, minerAddress, grindUrl, requestSignal);
    try {
      response = credit
        ? await fetch(grindUrl, { ...requestInit, headers: { ...requestInit.headers, "X-Grind-Credit": credit } })
        : await paidFetch(grindUrl, requestInit);
    } catch (err) {
      if (signal?.aborted) {
        throw err;
      }
      if (credit) {
        // No payment was made on this request; a lost reply costs at most one credit.
        throw new Error(`Remote GPU grind request failed (prepaid credit, nothing charged): ${err instanceof Error ? err.message : String(err)}`);
      }
      if (timeoutSignal.aborted) {
        resetPaymentFetch();
        throw new Error(`Remote GPU grind timed out (${GRIND_HTTP_TIMEOUT_MS / 1000}s); payment outcome is unknown`);
      }
      resetPaymentFetch();
      // A lost response can follow a settled payment. Do not replay an unknown paid request.
      throw new Error(`Remote GPU grind request failed; payment outcome is unknown: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (response.ok) {
      if (credit) noteCreditUsed(minerAddress, grindUrl);
      break;
    }
    if (credit && (response.status === 402 || response.status === 422)) {
      const creditBody = await response.clone().json().catch(() => null) as { credits_left?: unknown; unknown?: unknown } | null;
      if (response.status === 402 && (creditBody?.credits_left === 0 || creditBody?.unknown === true)) {
        // Pack used up or unknown to the service: forget it and buy or pay afresh.
        dropCredit(minerAddress, grindUrl);
        continue;
      }
      if (response.status === 422) {
        // This target costs more than the pack covers: pay for this one grind directly.
        skipCredit = true;
        continue;
      }
    }

    const body = await response.text().catch(() => "");
    const bodyDetail = extractErrorDetail(body);
    const paymentRequiredB64 = response.headers.get("payment-required");
    let reason = "";
    if (paymentRequiredB64) {
      try {
        const decoded = JSON.parse(Buffer.from(paymentRequiredB64, "base64").toString());
        reason = decoded.error || "";
      } catch { /* ignore decode errors */ }
    }

    const combinedError = `${reason} ${bodyDetail}`.trim();
    const stalePaymentSession = /No matching payment requirements|facilitator|payment session|authorization/i.test(combinedError);
    if (attempt === 1 && response.status === 402 && stalePaymentSession) {
      resetPaymentFetch();
      continue;
    }

    if (response.status === 402) {
      resetPaymentFetch();
      if (reason.includes("insufficient_balance")) {
        throw new Error("x402 GPU payment failed: insufficient USDC balance");
      } else if (reason.includes("simulation_failed")) {
        throw new Error(`x402 GPU payment failed: EVM simulation failed; check balance, policy, and service settlement RPC [${reason}]`);
      } else if (attempt === 1) {
        continue;
      } else {
        throw new Error(`x402 GPU payment failed: ${reason || bodyDetail.slice(0, 200) || "unknown"}`);
      }
    }
    if (unchargedStale(response.status, response.headers, body)) {
      throw new GrindStaleError();
    }
    if (uncharged503(response.status, response.headers, body)) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new GrindBusyError(Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 60) * 1000 : 10_000, bodyDetail.slice(0, 120));
    }
    if (credit && response.status >= 500) {
      // The service refunds the credit when no nonce is delivered; nothing was paid on this request.
      throw new Error(`GrindProxy HTTP ${response.status} (prepaid credit, nothing charged): ${bodyDetail.slice(0, 120)}`);
    }
    if (response.status === 504) {
      throw new Error("Remote GPU service timed out; payment outcome is unknown");
    }
    if (response.status >= 500) throw new Error(`GrindProxy HTTP ${response.status}; payment outcome is unknown`);
    throw new Error(`GrindProxy HTTP ${response.status}: ${(bodyDetail || body).slice(0, 200)}`);
  }

  if (!response || !response.ok) {
    throw new Error("x402 GPU payment failed: no successful response");
  }

  const data = (await response.json()) as { nonce?: string; elapsed?: number };

  if (!data.nonce) {
    throw new Error("GrindProxy returned no nonce");
  }

  const [s, ns] = process.hrtime(start);
  const totalElapsed = s + ns / 1_000_000_000;

  return {
    nonce: BigInt(data.nonce),
    attempts: 0n, // remote — unknown
    elapsed: data.elapsed ?? totalElapsed,
    hashrate: 0, // remote — unknown
  };
}
