/**
 * Prepaid grind credits. One x402 payment buys a small pack from the grind service, and each
 * grind then sends the credit token instead of paying, so it skips an on-chain settlement wait.
 * The pack never costs more than the signing policy's per-request cap.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { ensureApowDir } from "./policy/paths";
import { loadPolicy } from "./policy/policy";

const MAX_PACK = 10;

interface StoredCredit {
  token: string;
  left: number;
  service: string;
}

function creditsPath(): string {
  return join(ensureApowDir(), "grind-credits.json");
}

function readAll(): Record<string, StoredCredit> {
  const path = creditsPath();
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, StoredCredit>;
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, StoredCredit>): void {
  const path = creditsPath();
  writeFileSync(path, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  try {
    chmodSync(path, 0o600);
  } catch {
    // Best effort.
  }
}

function key(address: string, service: string): string {
  return `${new URL(service).origin}|${address.toLowerCase()}`;
}

export function getStoredCredit(address: string, grindUrl: string): string | null {
  const entry = readAll()[key(address, grindUrl)];
  return entry && entry.left > 0 ? entry.token : null;
}

export function noteCreditUsed(address: string, grindUrl: string): void {
  const all = readAll();
  const entry = all[key(address, grindUrl)];
  if (!entry) return;
  entry.left = Math.max(0, entry.left - 1);
  writeAll(all);
}

export function dropCredit(address: string, grindUrl: string): void {
  const all = readAll();
  delete all[key(address, grindUrl)];
  writeAll(all);
}

/** How many grinds fit under the per-request cap at this unit price (at least 1, at most 10). */
export function packSize(unitPriceUsd: number, maxPerRequestUsdc: number): number {
  if (!Number.isFinite(unitPriceUsd) || unitPriceUsd <= 0) return 1;
  return Math.max(1, Math.min(MAX_PACK, Math.floor((maxPerRequestUsdc + 1e-9) / unitPriceUsd)));
}

/**
 * Buys a pack with the given paying fetch. Returns the token, or null when the service has no
 * credits or the purchase failed (the caller then pays per grind as before).
 */
export async function buyCredits(
  paidFetch: typeof fetch,
  address: string,
  grindUrl: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const origin = new URL(grindUrl).origin;
  const health = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? r.json() as Promise<{ price?: string }> : null))
    .catch(() => null);
  const unit = Number(String(health?.price ?? "").replace(/^\$/, ""));
  const grinds = packSize(unit, loadPolicy().x402.maxPerRequestUsdc);
  if (grinds < 2) return null; // a pack of one saves nothing over paying per grind
  // The token is ours: made and saved before paying, and only its hash is sent. If the reply
  // is lost the pack is not, because the service switches it on once the payment is on chain.
  const token = "gc_" + randomBytes(32).toString("hex");
  const all = readAll();
  all[key(address, grindUrl)] = { token, left: grinds, service: origin };
  writeAll(all);
  const forget = () => { dropCredit(address, grindUrl); return null; };
  let response: Response;
  try {
    response = await paidFetch(`${origin}/credits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, grinds, token_hash: createHash("sha256").update(token).digest("hex") }),
      signal,
    });
  } catch (err) {
    // Refused before signing (policy cap): nothing was paid, pay per grind instead.
    if (err instanceof Error && err.name === "PolicyDeniedError") return forget();
    // Otherwise the payment may be out: keep the token; the service confirms it from the chain.
    return token;
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    let charged: unknown;
    try { charged = (JSON.parse(body) as { charged?: unknown }).charged; } catch { /* not JSON */ }
    // x402 never settles a reply of 400 or more, so only a final 402 (payment rejected, or a
    // settlement that failed after the transfer may have gone out) leaves the outcome open.
    if (response.status !== 402 || (charged === false && !response.headers.get("payment-response"))) return forget();
    return token;
  }
  return token;
}
