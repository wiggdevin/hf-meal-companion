/** Atomic spend reservation (`ai_spend_reserve_split`), settlement, and capture daily caps. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";

export type CapState = "ok" | "warn" | "blocked";
export const GROUNDING_COST_PER_QUERY_USD = 14 / 1000;
export const GROUNDING_QUERIES_RESERVED = 10;
export const DEFAULT_OPENROUTER_ATTEMPT_CEILING_USD = 0.25;
export const DEFAULT_GLOBAL_SPEND_CAP_USD = 50;
export const DEFAULT_BACKGROUND_SPEND_CAP_USD = 10;
export const DEFAULT_INTERACTIVE_SHARE = 0.7;
export const INTERACTIVE_RESERVATION_TTL_SECONDS = 90; // 60 s route maxDuration + 30 s margin.
export const BACKGROUND_RESERVATION_TTL_SECONDS = 300;
export const MAX_OPENROUTER_ATTEMPT_CEILING_USD = 5;
const [DEFAULT_SOFT, DEFAULT_HARD, DEFAULT_SPEND_CAP_USD, MAX_ENV_USD, SWEEP_CHANCE] = [30, 100, 2, 1_000_000, 0.02];
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const usd = (n: unknown) => (typeof n === "number" ? n : Number(n));
export const groundingCostUsd = (webSearchQueries: number): number =>
  Number.isFinite(webSearchQueries) && webSearchQueries > 0 ? webSearchQueries * GROUNDING_COST_PER_QUERY_USD : 0;
const strictDecimal = (raw: string | undefined): number | null => {
  const text = raw?.trim() ?? "";
  if (!/^\d{1,9}(\.\d{1,9})?$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) && n <= MAX_ENV_USD ? n : null;
};

function usdFromEnv(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value.trim().length === 0) return fallback;
  const parsed = strictDecimal(value);
  if (parsed === null) console.error(`${name} is not a plain non-negative decimal; using the default`, { value });
  return parsed ?? fallback;
}

export function openRouterAttemptCeilingUsd(): number {
  const value = usdFromEnv("AI_OPENROUTER_ATTEMPT_CEILING_USD", DEFAULT_OPENROUTER_ATTEMPT_CEILING_USD);
  if (value > 0 && value <= MAX_OPENROUTER_ATTEMPT_CEILING_USD) return value;
  if (value > MAX_OPENROUTER_ATTEMPT_CEILING_USD) {
    console.error("AI_OPENROUTER_ATTEMPT_CEILING_USD is above the maximum; clamping", { value, max: MAX_OPENROUTER_ATTEMPT_CEILING_USD });
    return MAX_OPENROUTER_ATTEMPT_CEILING_USD;
  }
  console.error("AI_OPENROUTER_ATTEMPT_CEILING_USD must be above 0; using the default", { value });
  return DEFAULT_OPENROUTER_ATTEMPT_CEILING_USD;
}

export function openRouterAttemptCost(costUsd: number): number {
  const allowance = openRouterAttemptCeilingUsd();
  if (costUsd > allowance) {
    console.warn("OpenRouter attempt cost more than its configured allowance; recorded in full", { cost_usd: costUsd, allowance_usd: allowance });
  }
  return costUsd;
}
export const spendCapUsd = (): number => usdFromEnv("AI_DAILY_SPEND_CAP_USD", DEFAULT_SPEND_CAP_USD);
export const globalSpendCapUsd = (): number => usdFromEnv("AI_GLOBAL_DAILY_SPEND_CAP_USD", DEFAULT_GLOBAL_SPEND_CAP_USD);
export function interactiveShare(): number {
  const raw = process.env.AI_INTERACTIVE_SHARE;
  if (raw === undefined || raw.trim().length === 0) return DEFAULT_INTERACTIVE_SHARE;
  const parsed = strictDecimal(raw);
  const value = parsed === null || !(parsed > 0 && parsed <= 1) ? null : round6(parsed);
  if (value !== null && value > 0) return value;
  console.error("AI_INTERACTIVE_SHARE must be a plain decimal above 0 and at most 1; using the default", { value: raw });
  return DEFAULT_INTERACTIVE_SHARE;
}
export const backgroundSpendCapUsd = (): number =>
  Math.min(
    usdFromEnv("AI_BACKGROUND_DAILY_SPEND_CAP_USD", DEFAULT_BACKGROUND_SPEND_CAP_USD),
    round6(globalSpendCapUsd() * (1 - interactiveShare())),
  );
export const interactiveReserveUsd = (): number =>
  usdFromEnv("AI_INTERACTIVE_RESERVE_USD", round6(spendCapUsd() * interactiveShare()));
export type SpendReservation = { id: string; amountUsd: number };

function unavailable(userId: string, error: unknown): HttpError {
  console.error("ai spend reservation failed; refusing the call (fail closed)", {
    user_id: userId, error: error instanceof Error ? error.message : error,
  });
  return new HttpError(503, "spend_unavailable", "The spend check is unavailable. Try again.", { cause: error });
}
/** Fail closed: reserves against user, global, and background/interactive splits before any provider I/O. */
export async function reserveSpend(
  admin: SupabaseClient, userId: string, amountUsd: number, opts: { background?: boolean } = {},
): Promise<SpendReservation> {
  if (typeof amountUsd !== "number" || !Number.isFinite(amountUsd) || amountUsd < 0) {
    throw unavailable(userId, new Error(`invalid spend estimate: ${String(amountUsd)}`));
  }
  const cap = spendCapUsd();
  const globalCap = globalSpendCapUsd();
  const background = opts.background === true;
  let result: { data: unknown; error: unknown };
  try {
    result = await admin.rpc("ai_spend_reserve_split", {
      p_user_id: userId, p_amount_usd: amountUsd, p_user_cap_usd: cap, p_global_cap_usd: globalCap,
      p_ttl_seconds: background ? BACKGROUND_RESERVATION_TTL_SECONDS : INTERACTIVE_RESERVATION_TTL_SECONDS,
      p_background: background, p_background_cap_usd: backgroundSpendCapUsd(),
      p_interactive_reserve_usd: interactiveReserveUsd(),
    });
  } catch (error) {
    throw unavailable(userId, error);
  }
  if (result.error) throw unavailable(userId, result.error);
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as {
    reservation_id?: unknown; allowed?: unknown; reason?: unknown; user_committed_usd?: unknown;
  } | null | undefined;
  if (!row || typeof row.allowed !== "boolean") {
    throw unavailable(userId, new Error("ai_spend_reserve_split returned an unexpected row"));
  }
  if (!row.allowed) {
    if (row.reason === "global_cap") {
      console.error("global daily AI spend ceiling reached; refusing model calls", { ceiling_usd: globalCap });
      throw new HttpError(429, "spend_cap", "daily AI spend cap reached for today. Try again tomorrow.");
    }
    if (row.reason === "background_cap" || row.reason === "background_user_cap") {
      console.warn("background AI spend limit reached; refusing the background call", { reason: row.reason, user_id: userId });
      throw new HttpError(429, "spend_cap", "daily background AI spend limit reached for today.");
    }
    const spent = usd(row.user_committed_usd);
    throw new HttpError(429, "spend_cap", `daily AI spend cap reached: $${(Number.isFinite(spent) ? spent : cap).toFixed(2)} of $${cap.toFixed(2)}`);
  }
  if (typeof row.reservation_id !== "string") {
    throw unavailable(userId, new Error("ai_spend_reserve_split allowed without a reservation id"));
  }
  return { id: row.reservation_id, amountUsd };
}
/** Never throws; retries once, leaving expired holds for `ai_spend_sweep`. */
export async function settleSpend(
  admin: SupabaseClient, reservation: SpendReservation, actualUsd: number, opts: { sweepChance?: number } = {},
): Promise<void> {
  const actual = Number.isFinite(actualUsd) && actualUsd > 0 ? actualUsd : 0;
  if (actual > reservation.amountUsd) {
    console.warn("ai call cost more than its reservation; recorded in full (bounded overshoot)", {
      reservation_id: reservation.id, reserved_usd: reservation.amountUsd, actual_usd: actual,
    });
  }
  let lastError: unknown = null;
  let settled = false;
  for (let i = 0; i < 2 && !settled; i++) {
    try {
      const { error } = await admin.rpc("ai_spend_settle", { p_reservation_id: reservation.id, p_actual_usd: actual });
      if (error) lastError = error; else settled = true;
    } catch (error) {
      lastError = error;
    }
  }
  if (!settled) {
    console.error("ai spend settle failed; the reservation stays open for ai_spend_sweep to reconcile", {
      reservation_id: reservation.id, actual_usd: actual, error: lastError,
    });
  }
  if (Math.random() < (opts.sweepChance ?? SWEEP_CHANCE)) await sweepSpend(admin);
}

export async function sweepSpend(admin: SupabaseClient): Promise<void> {
  try {
    const { error } = await admin.rpc("ai_spend_sweep", { p_max: 100 });
    if (error) console.error("ai_spend_sweep failed", { error });
  } catch (error) {
    console.error("ai_spend_sweep failed", { error });
  }
}

function readCap(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}
export const softCap = (env: Record<string, string | undefined> = process.env) => readCap(env.CAPTURE_DAILY_SOFT_CAP, DEFAULT_SOFT);
export const hardCap = (env: Record<string, string | undefined> = process.env) => readCap(env.CAPTURE_DAILY_HARD_CAP, DEFAULT_HARD);
export function capState(usedToday: number, soft: number, hard: number): CapState {
  if (hard === 0 || usedToday >= hard) return "blocked";
  return soft > 0 && usedToday >= soft ? "warn" : "ok";
}
