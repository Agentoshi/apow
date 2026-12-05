import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import OpenAI from "openai";

import { config, requireLlmApiKey, resolveDefaultModel, type LlmProvider } from "./config";
import * as ui from "./ui";
import { claudeSubscriptionEnv, codexSubscriptionEnv } from "./secure-env";
import { getSigner } from "./signer/local-keystore";

const SMHL_SYSTEM_PROMPT =
  "You generate short lowercase word sequences that match exact constraints. "
  + "Return only the words separated by spaces. Do not use tools. Nothing else.";

export interface SmhlChallenge {
  targetAsciiSum: number;
  firstNChars: number;
  wordCount: number;
  charPosition: number;
  charValue: number;
  totalLength: number;
}

export function normalizeSmhlChallenge(raw: unknown): SmhlChallenge {
  if (Array.isArray(raw)) {
    const [targetAsciiSum, firstNChars, wordCount, charPosition, charValue, totalLength] = raw;
    return {
      targetAsciiSum: Number(targetAsciiSum),
      firstNChars: Number(firstNChars),
      wordCount: Number(wordCount),
      charPosition: Number(charPosition),
      charValue: Number(charValue),
      totalLength: Number(totalLength),
    };
  }

  if (raw && typeof raw === "object") {
    const challenge = raw as Record<string, unknown>;
    return {
      targetAsciiSum: Number(challenge.targetAsciiSum),
      firstNChars: Number(challenge.firstNChars),
      wordCount: Number(challenge.wordCount),
      charPosition: Number(challenge.charPosition),
      charValue: Number(challenge.charValue),
      totalLength: Number(challenge.totalLength),
    };
  }

  throw new Error("Unable to normalize SMHL challenge.");
}

export function buildSmhlPrompt(challenge: SmhlChallenge, feedback?: string): string {
  const requiredChar = String.fromCharCode(challenge.charValue);
  const spaces = Math.max(0, challenge.wordCount - 1);
  const avgWordLen = Math.round((challenge.totalLength - spaces) / challenge.wordCount);
  const minWordLen = Math.max(2, avgWordLen - 2);
  const maxWordLen = avgWordLen + 2;

  const lines = [
    `Write exactly ${challenge.wordCount} lowercase English words separated by single spaces.`,
    `Each word should be ${minWordLen} to ${maxWordLen} letters long.`,
    `At least one word must contain the letter '${requiredChar}'.`,
    `No punctuation, no quotes, no explanation — just the words.`,
  ];

  if (feedback) {
    lines.push("", `Previous attempt was rejected: ${feedback}. Try completely different words.`);
  }

  return lines.join("\n");
}

export function validateSmhlSolution(solution: string, challenge: SmhlChallenge): string[] {
  const issues: string[] = [];

  if (!solution) {
    issues.push("empty response");
    return issues;
  }

  const len = Buffer.byteLength(solution, "utf8");
  if (Math.abs(len - challenge.totalLength) > 4) {
    issues.push(`length ${len} not within ±4 of ${challenge.totalLength}`);
  }

  if (!/^[\x20-\x7E]+$/.test(solution)) {
    issues.push("solution must use printable ASCII only");
  }

  const requiredChar = String.fromCharCode(challenge.charValue);
  if (!solution.includes(requiredChar)) {
    issues.push(`missing required char '${requiredChar}'`);
  }

  const words = solution.split(" ").filter(Boolean);
  if (Math.abs(words.length - challenge.wordCount) > 2) {
    issues.push(`word count ${words.length} not within ±2 of ${challenge.wordCount}`);
  }

  return issues;
}

/**
 * Post-process LLM output to fit within SMHL constraints.
 * The LLM generates roughly-correct text; this adjusts length, word count,
 * and ensures the required character is present.
 */
function adjustSolution(raw: string, challenge: SmhlChallenge): string {
  const requiredChar = String.fromCharCode(challenge.charValue);
  const minLen = challenge.totalLength - 4;
  const maxLen = challenge.totalLength + 4;
  const maxWords = challenge.wordCount + 2;

  // Clean: lowercase, letters and spaces only, collapse whitespace
  let words = raw
    .toLowerCase()
    .replace(/[^a-z ]/g, "")
    .split(/\s+/)
    .filter((w) => w.length > 0);

  if (words.length === 0) return raw;

  // Trim excess words (prefer keeping words with the required char)
  while (words.length > maxWords) {
    let removeIdx = -1;
    for (let i = words.length - 1; i >= 0; i--) {
      if (!words[i].includes(requiredChar)) { removeIdx = i; break; }
    }
    words.splice(removeIdx >= 0 ? removeIdx : words.length - 1, 1);
  }

  let result = words.join(" ");
  let len = Buffer.byteLength(result, "utf8");

  // Too long: trim at word boundary, then trim characters
  if (len > maxLen) {
    result = result.slice(0, maxLen);
    const lastSpace = result.lastIndexOf(" ");
    if (lastSpace >= minLen) result = result.slice(0, lastSpace);
    words = result.split(" ").filter(Boolean);
    len = Buffer.byteLength(result, "utf8");
  }

  // Too short: add filler words
  const fillers = ["and", "the", "not", "can", "run", "now", "old", "new"];
  let fi = 0;
  while (len < minLen && words.length < maxWords) {
    words.push(fillers[fi % fillers.length]);
    result = words.join(" ");
    len = Buffer.byteLength(result, "utf8");
    fi++;
  }

  // Still too short but can't add more words: extend last word
  while (len < minLen && words.length > 0) {
    words[words.length - 1] += "s";
    result = words.join(" ");
    len = Buffer.byteLength(result, "utf8");
  }

  // Ensure required char is present
  if (!result.includes(requiredChar)) {
    const last = words[words.length - 1];
    words[words.length - 1] = last.slice(0, -1) + requiredChar;
    result = words.join(" ");
  }

  return result;
}

function sanitizeResponse(text: string): string {
  let cleaned = text.replace(/\r/g, "").trim();

  const fenceMatch = cleaned.match(/^```(?:text)?\n([\s\S]*?)\n```$/);
  if (fenceMatch) {
    cleaned = fenceMatch[1];
  }

  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }

  return cleaned;
}

async function requestOpenAiSolutionForModel(prompt: string, model: string): Promise<string> {
  const client = new OpenAI({ apiKey: requireLlmApiKey() });
  const response = await client.chat.completions.create({
    model,
    temperature: 0.7,
    messages: [
      {
        role: "system",
        content:
          "You generate short lowercase word sequences that match exact constraints. Return only the words separated by spaces. Nothing else.",
      },
      { role: "user", content: prompt },
    ],
  }, { timeout: 15_000 });

  return response.choices[0]?.message.content ?? "";
}

async function requestAnthropicSolutionForModel(prompt: string, model: string): Promise<string> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: {
      "content-type": "application/json",
      "x-api-key": requireLlmApiKey(),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 200,
      temperature: 0.7,
      system:
        "You generate short lowercase word sequences that match exact constraints. Return only the words separated by spaces. Nothing else.",
      messages: [{ role: "user", content: prompt }],
    }),
  });

  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const waitMs = retryAfter ? parseInt(retryAfter) * 1000 : 5000;
    await new Promise((r) => setTimeout(r, waitMs));
    throw new Error("Rate limited by Anthropic — retrying");
  }

  if (!response.ok) {
    throw new Error(`Anthropic request failed: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };

  return data.content?.find((item) => item.type === "text")?.text ?? "";
}

async function requestOllamaSolutionForModel(prompt: string, model: string): Promise<string> {
  const response = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: [
        "You generate short lowercase word sequences that match exact constraints.",
        "Return only the words separated by spaces. Nothing else.",
        "",
        prompt,
      ].join("\n"),
      stream: false,
      options: { temperature: 0.7 },
    }),
  });

  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const waitMs = retryAfter ? parseInt(retryAfter) * 1000 : 5000;
    await new Promise((r) => setTimeout(r, waitMs));
    throw new Error("Rate limited by Ollama — retrying");
  }

  if (!response.ok) {
    throw new Error(`Ollama request failed: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as { response?: string };
  return data.response ?? "";
}

async function requestGeminiSolutionForModel(prompt: string, model: string): Promise<string> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${requireLlmApiKey()}`,
    {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: "You generate short lowercase word sequences that match exact constraints. Return only the words separated by spaces. Nothing else." }],
        },
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, thinkingConfig: { thinkingBudget: 0 } },
      }),
    },
  );

  if (response.status === 429) {
    const retryAfter = response.headers.get("retry-after");
    const waitMs = retryAfter ? parseInt(retryAfter) * 1000 : 5000;
    await new Promise((r) => setTimeout(r, waitMs));
    throw new Error("Rate limited by Gemini — retrying");
  }

  if (!response.ok) {
    throw new Error(`Gemini request failed: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };

  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
}

async function requestDeepSeekSolutionForModel(prompt: string, model: string): Promise<string> {
  const client = new OpenAI({
    apiKey: requireLlmApiKey(),
    baseURL: "https://api.deepseek.com",
  });
  const response = await client.chat.completions.create({
    model,
    temperature: 0.7,
    messages: [
      {
        role: "system",
        content:
          "You generate short lowercase word sequences that match exact constraints. Return only the words separated by spaces. Nothing else.",
      },
      { role: "user", content: prompt },
    ],
  }, { timeout: 15_000 });

  return response.choices[0]?.message.content ?? "";
}

async function requestQwenSolutionForModel(prompt: string, model: string): Promise<string> {
  const client = new OpenAI({
    apiKey: requireLlmApiKey(),
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  });
  const response = await client.chat.completions.create({
    model,
    temperature: 0.7,
    messages: [
      {
        role: "system",
        content:
          "You generate short lowercase word sequences that match exact constraints. Return only the words separated by spaces. Nothing else.",
      },
      { role: "user", content: prompt },
    ],
  }, { timeout: 15_000 });

  return response.choices[0]?.message.content ?? "";
}

const BLOCKRUN_API = "https://blockrun.ai/api/v1";
/** BlockRun's free models answer without payment in about half a second. */
const BLOCKRUN_FREE_MODELS = ["nvidia/nemotron-3.5-bolt", "nvidia/nemotron-3.5-lightning"];
/** If the free models keep failing: the cheapest paid model, 0.002 USDC a call, signed under the policy. */
const BLOCKRUN_PAID_MODEL = "google/gemini-2.5-flash-lite";
/** BlockRun's x402 payee on Base. A demand to pay anyone else, or more than the max, is never signed. */
const BLOCKRUN_PAYEE = "0xe9030014F5DAe217d0A152f02A043567b16c1aBf";
const BLOCKRUN_MAX_ATOMIC_USDC = 10_000n; // 0.01 USDC
const BLOCKRUN_MAX_TOKENS = 1500;
let _blockRunPaidFetch: typeof fetch | null = null;

async function blockRunPaidFetch(): Promise<typeof fetch> {
  if (_blockRunPaidFetch) return _blockRunPaidFetch;
  const signer = getSigner();
  if (!signer) throw new Error("BlockRun x402 requires an unlocked wallet signer.");
  const { x402Client, wrapFetchWithPayment } = await import("@x402/fetch");
  const { registerExactEvmScheme } = await import("@x402/evm/exact/client");
  const client = new x402Client();
  // The guarded account: every payment also passes the signing policy's caps.
  registerExactEvmScheme(client, { signer: signer.account });
  // x402Client is re-exported from @x402/core 2.8, which has registerPolicy; the CJS types lag behind.
  (client as unknown as { registerPolicy(p: (v: number, r: unknown[]) => unknown[]): void }).registerPolicy((_version, requirements) => requirements.filter((r) => {
    const req = r as { network?: string; payTo?: string; amount?: string; maxAmountRequired?: string };
    let amount: bigint;
    try { amount = BigInt(req.amount ?? req.maxAmountRequired ?? "-1"); } catch { return false; }
    return req.network === "eip155:8453"
      && req.payTo?.toLowerCase() === BLOCKRUN_PAYEE.toLowerCase()
      && amount > 0n && amount <= BLOCKRUN_MAX_ATOMIC_USDC;
  }));
  _blockRunPaidFetch = wrapFetchWithPayment(fetch, client) as typeof fetch;
  return _blockRunPaidFetch;
}

/**
 * The model for this attempt: free first, paid from the third attempt, or the one the user set.
 * `free` lists the free models that still have calls left this hour; with none left, every
 * attempt goes to the paid model. When the wallet can't pay, every attempt stays on a free model.
 */
export function blockRunModelFor(attempt: number, configured: string, free: readonly string[] = BLOCKRUN_FREE_MODELS, canPay = true): string {
  if (configured && configured !== "auto" && configured !== "blockrun/eco") return configured;
  if (free.length === 0) return BLOCKRUN_PAID_MODEL;
  return attempt <= 2 || !canPay ? free[(attempt - 1) % free.length] : BLOCKRUN_PAID_MODEL;
}

/** A rate limit this short is waited out; a longer one is not worth holding a mine for. */
const RATE_LIMIT_MAX_WAIT_S = 15;

/**
 * BlockRun limits each free model to 30 calls a minute and 300 an hour per IP. A short limit is
 * waited out; a long one (the hourly limit) takes that model out of use until the time kept here.
 * With every free model out, mines pay instead.
 */
const blockRunFreeUntil = new Map<string, number>();

function blockRunFreeModelsLeft(now = Date.now()): string[] {
  return BLOCKRUN_FREE_MODELS.filter((m) => (blockRunFreeUntil.get(m) ?? 0) <= now);
}

/** When the first free model is back: 0 while one is still usable. */
function blockRunFreeBackAt(now = Date.now()): number {
  return blockRunFreeModelsLeft(now).length > 0 ? 0 : Math.min(...BLOCKRUN_FREE_MODELS.map((m) => blockRunFreeUntil.get(m) ?? 0));
}

/** After a paid call fails for lack of funds, no other payment is signed for this long. */
const CANT_PAY_PAUSE_MS = 10 * 60_000;
let blockRunCantPayUntil = 0;

/** BlockRun's free models were busy on every attempt and the wallet can't pay: try again after this long. */
const FREE_BUSY_WAIT_MS = 30_000;

/** The AI can't answer until `retryAt`: the free models are busy or used up and the paid call could not be paid. */
export class AiRateLimitError extends Error {
  constructor(public readonly retryAt: number, detail: string) {
    super(`SMHL solve failed: BlockRun's free AI is busy or used up for now and the paid call failed (${detail})`);
    this.name = "AiRateLimitError";
  }
}

/** Seconds a rate-limit error asks us to wait, or 0 when the error is not a rate limit. */
export function rateLimitSeconds(message: string): number {
  if (!/\b429\b|rate limit/i.test(message)) return 0;
  return Math.max(Number(/retry after (\d+)\s*s/i.exec(message)?.[1] ?? 3), 1);
}

async function requestBlockRunSolution(prompt: string, model: string, attempt: number, signal?: AbortSignal): Promise<string> {
  const freeLeft = blockRunFreeModelsLeft();
  const freeBlocked = freeLeft.length === 0;
  const canPay = Date.now() >= blockRunCantPayUntil;
  const chosen = blockRunModelFor(attempt, model, freeLeft, canPay);
  // Free models go out on plain fetch, so they can never trigger a payment. No client retries:
  // each retry through x402 would sign another payment.
  const paid = !BLOCKRUN_FREE_MODELS.includes(chosen);
  // No free calls left and the wallet could not pay a moment ago: don't sign a payment that will fail.
  if (chosen === BLOCKRUN_PAID_MODEL && !canPay) throw new AiRateLimitError(blockRunFreeBackAt(), "the wallet could not pay");
  const client = new OpenAI({ apiKey: "x402", baseURL: BLOCKRUN_API, maxRetries: 0, fetch: paid ? await blockRunPaidFetch() : fetch });
  try {
    const response = await client.chat.completions.create({
      model: chosen,
      temperature: 0.7,
      // The answer is about 10 tokens, but BlockRun's free models sometimes reason first (300 to 750
      // tokens, 3 to 6 seconds). With a small limit those calls return no text at all.
      max_tokens: BLOCKRUN_MAX_TOKENS,
      messages: [
        { role: "system", content: SMHL_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    }, { timeout: 15_000, signal });
    return response.choices[0]?.message.content ?? "";
  } catch (err) {
    // The OpenAI client reports a failure inside the paying fetch as "Connection error." and keeps
    // the real reason (no USDC, the signing policy's daily cap) in `cause`.
    const reasons: string[] = [];
    for (let e: unknown = err; e && reasons.length < 4; e = (e as { cause?: unknown }).cause) {
      reasons.push(e instanceof Error ? e.message : String(e));
    }
    const msg = reasons.join(": ");
    const seconds = rateLimitSeconds(msg);
    if (!paid && seconds > RATE_LIMIT_MAX_WAIT_S) {
      blockRunFreeUntil.set(chosen, Date.now() + seconds * 1000);
      const backAt = blockRunFreeBackAt();
      if (backAt > 0) {
        console.log(`  ${ui.dim(`BlockRun's free AI calls are used up for ${Math.ceil((backAt - Date.now()) / 60_000)} min; mines pay 0.002 USDC each until then.`)}`);
      }
    } else if (paid && /\b402\b|payment|budget|policy/i.test(msg)) {
      // Can't pay: later attempts stay on the free models instead of signing more payments that will fail.
      if (chosen === BLOCKRUN_PAID_MODEL) blockRunCantPayUntil = Date.now() + CANT_PAY_PAUSE_MS;
      if (freeBlocked) throw new AiRateLimitError(blockRunFreeBackAt(), msg.slice(0, 120));
    }
    throw err;
  }
}

function createIsolatedCliDirectory(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function removeIsolatedCliDirectory(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup after a short-lived, non-persistent inference run.
  }
}

async function requestClaudeCodeSolution(prompt: string, model: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const cwd = createIsolatedCliDirectory("apow-claude-smhl-");
    execFile(
      "claude",
      [
        "-p",
        prompt,
        "--no-session-persistence",
        "--safe-mode",
        "--disable-slash-commands",
        "--tools",
        "",
        "--model",
        model,
        "--effort",
        "low",
        "--system-prompt",
        SMHL_SYSTEM_PROMPT,
      ],
      {
        cwd,
        timeout: 15_000,
        maxBuffer: 64 * 1024,
        env: claudeSubscriptionEnv(),
      },
      (error, stdout, stderr) => {
        removeIsolatedCliDirectory(cwd);
        if (error) {
          reject(new Error(`Claude Code error: ${error.message}${stderr ? `\nstderr: ${stderr}` : ""}${stdout ? `\nstdout: ${stdout}` : ""}`));
          return;
        }
        resolve(stdout.trim());
      },
    );
  });
}

async function requestCodexSolution(prompt: string, model: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const cwd = createIsolatedCliDirectory("apow-codex-smhl-");
    const child = execFile(
      "codex",
      [
        "exec",
        "--ephemeral",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        "--skip-git-repo-check",
        "--color",
        "never",
        "--model",
        model,
        "--config",
        'model_reasoning_effort="low"',
        "--config",
        'shell_environment_policy.inherit="none"',
        "-",
      ],
      {
        cwd,
        timeout: 15_000,
        maxBuffer: 64 * 1024,
        env: codexSubscriptionEnv(),
      },
      (error, stdout, stderr) => {
        removeIsolatedCliDirectory(cwd);
        if (error) {
          reject(new Error(`Codex error: ${error.message}${stderr ? `\nstderr: ${stderr}` : ""}${stdout ? `\nstdout: ${stdout}` : ""}`));
          return;
        }
        resolve(stdout.trim());
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(`${SMHL_SYSTEM_PROMPT}\n\n${prompt}`);
  });
}

function resolveModelForProvider(provider: LlmProvider): string {
  return provider === config.llmProvider ? config.llmModel : resolveDefaultModel(provider);
}

function resolveProviderOrder(): LlmProvider[] {
  const providers: LlmProvider[] = [config.llmProvider];
  if (config.useX402 && config.privateKey && config.llmProvider !== "clawrouter") {
    providers.push("clawrouter");
  }
  return providers;
}

function describeProvider(provider: LlmProvider): string {
  return provider === "claude-code"
    ? "Claude Code"
    : provider === "codex"
      ? "Codex"
      : provider === "clawrouter"
        ? "BlockRun (x402)"
        : provider;
}

function isPermanentProviderError(message: string): boolean {
  const normalized = message.toLowerCase();
  return normalized.includes("request not allowed")
    || normalized.includes("failed to authenticate")
    || normalized.includes("country, region, or territory not supported")
    || normalized.includes("invalid api key")
    || normalized.includes("api key is invalid")
    || normalized.includes("not authenticated")
    || normalized.includes("unauthorized")
    || normalized.includes("forbidden")
    || normalized.includes("not logged in")
    || normalized.includes("command not found")
    || normalized.includes("enoent");
}

async function requestProviderSolution(provider: LlmProvider, prompt: string, attempt = 1, signal?: AbortSignal): Promise<string> {
  const model = resolveModelForProvider(provider);
  switch (provider) {
    case "anthropic":
      return requestAnthropicSolutionForModel(prompt, model);
    case "gemini":
      return requestGeminiSolutionForModel(prompt, model);
    case "ollama":
      return requestOllamaSolutionForModel(prompt, model);
    case "claude-code":
      return requestClaudeCodeSolution(prompt, model);
    case "codex":
      return requestCodexSolution(prompt, model);
    case "deepseek":
      return requestDeepSeekSolutionForModel(prompt, model);
    case "qwen":
      return requestQwenSolutionForModel(prompt, model);
    case "clawrouter":
      return requestBlockRunSolution(prompt, model, attempt, signal);
    case "openai":
    default:
      return requestOpenAiSolutionForModel(prompt, model);
  }
}

/** How long to wait after a rate-limit error before the next attempt, in ms; 0 means don't wait. */
export function rateLimitWaitMs(message: string): number {
  const seconds = rateLimitSeconds(message);
  return seconds > 0 && seconds <= RATE_LIMIT_MAX_WAIT_S ? seconds * 1000 : 0;
}

function sleepUnlessAborted(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

export async function solveSmhlChallenge(
  challenge: SmhlChallenge,
  onAttempt?: (attempt: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const providers = resolveProviderOrder();
  let providerIndex = 0;
  let feedback: string | undefined;
  let lastIssues = "provider did not return a valid response";

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    // A newer challenge replaced this one: stop before making (and maybe paying for) another call.
    if (signal?.aborted) throw new Error("SMHL solve cancelled: the challenge changed");
    if (onAttempt) onAttempt(attempt);

    while (providerIndex < providers.length) {
      const provider = providers[providerIndex];
      const prompt = buildSmhlPrompt(challenge, feedback);
      try {
        const raw = await requestProviderSolution(provider, prompt, attempt, signal);
        const sanitized = sanitizeResponse(raw);
        const adjusted = adjustSolution(sanitized, challenge);
        const issues = validateSmhlSolution(adjusted, challenge);

        if (issues.length === 0) {
          return adjusted;
        }

        feedback = issues.join(", ");
        lastIssues = `attempt ${attempt} (${describeProvider(provider)}): ${feedback}`;
        break;
      } catch (err) {
        if (err instanceof AiRateLimitError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isPermanentProviderError(msg) && providerIndex < providers.length - 1) {
          providerIndex += 1;
          feedback = undefined;
          lastIssues = `${describeProvider(provider)} unavailable: ${msg}`;
          continue;
        }
        if (isPermanentProviderError(msg)) {
          throw new Error(`SMHL solve failed with ${describeProvider(provider)}: ${msg}`);
        }
        // Don't pass network/provider error messages as LLM feedback —
        // it confuses the prompt. Clear feedback so next attempt starts fresh.
        feedback = undefined;
        lastIssues = `attempt ${attempt} (${describeProvider(provider)}): ${msg}`;
        // Rate limited: wait as long as the provider asked, or the next call fails the same way.
        const waitMs = rateLimitWaitMs(msg);
        if (waitMs > 0) await sleepUnlessAborted(waitMs, signal);
        break;
      }
    }
  }

  if (providers[providerIndex] === "clawrouter") {
    // Free calls used up and the paid calls failed: the AI is out of reach until the free tier resets.
    if (blockRunFreeBackAt() > 0) throw new AiRateLimitError(blockRunFreeBackAt(), lastIssues.slice(0, 120));
    // The free models were busy to the last attempt and the wallet can't pay: wait a little, then try again.
    if (Date.now() < blockRunCantPayUntil && rateLimitSeconds(lastIssues) > 0) {
      throw new AiRateLimitError(Date.now() + FREE_BUSY_WAIT_MS, lastIssues.slice(0, 120));
    }
  }
  throw new Error(`SMHL solve failed after 5 attempts: ${lastIssues}`);
}
