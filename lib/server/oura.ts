/** Oura OAuth2 authorization-code flow (single-use hashed state, CAS token rotation) and 2-day pull. */
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIanaTimeZone, type OauthTokens } from "@/lib/health/contract";
import { ringSamples } from "@/lib/health/ring-signals";
import { ringNights } from "@/lib/oura/details";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { localDateOf } from "@/lib/health/daily";
import { ouraGet, OuraRequestError } from "@/lib/oura/client";
import { ouraActivityToSamples, ouraReadinessToSamples, ouraSleepToSamples } from "@/lib/oura/map";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, readAccountZone } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { sealOauth } from "@/lib/server/crypto";
import { openOauthAnyKey as openOauth } from "@/lib/server/health-tokens";
import { hashToken, toBytea } from "@/lib/server/tokens";

const OURA_SCOPE = "daily";
const requestScope = (spo2: boolean, workout: boolean) =>
  [OURA_SCOPE, ...(spo2 ? ["spo2"] : []), ...(workout ? ["workout"] : [])].join(" ");
const first = <T,>(d: T | T[] | null): T | null => (Array.isArray(d) ? d[0] ?? null : d);
const must = <T,>(res: { data: T; error: unknown }, msg: string): T => { if (res.error) throw new HttpError(500, "internal", msg); return res.data; };
const env = (name: string) => process.env[name] || (() => { throw new HttpError(503, "unavailable", `${name} not set`); })();
export type OuraSourceRow = { id: string; user_id: string; oauth: string | null };
type TokenDeps = { fetchFn?: typeof fetch; now?: Date };
export const ouraAuthorizeUrl = (state: string, spo2 = false, workout = false) =>
  `https://cloud.ouraring.com/oauth/authorize?${new URLSearchParams({
    client_id: env("OURA_CLIENT_ID"), redirect_uri: env("OURA_REDIRECT_URI"), response_type: "code", scope: requestScope(spo2, workout), state,
  }).toString()}`;
export async function startOura(admin: SupabaseClient, userId: string, now: Date = new Date(), returnTo = "/settings", spo2 = false, workout = false): Promise<{ url: string }> {
  // The single-use state hash also binds the user's choice to this connection.
  const state = `${randomBytes(32).toString("base64url")}.${Buffer.from(returnTo).toString("base64url")}${spo2 ? ".spo2" : ""}${workout ? ".workout" : ""}`;
  must(await admin.from("oauth_states").insert({
    state_hash: toBytea(hashToken(state)), provider: "oura", user_id: userId, expires_at: new Date(now.getTime() + 600_000).toISOString(),
  }), "could not store the oauth state");
  return { url: ouraAuthorizeUrl(state, spo2, workout) };
}
async function exchange(body: Record<string, string>, fetchFn: typeof fetch, allowed: string, redirectScope?: string): Promise<OauthTokens> {
  const res = await fetchFn("https://api.ouraring.com/oauth/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...body, client_id: env("OURA_CLIENT_ID"), client_secret: env("OURA_CLIENT_SECRET") }).toString(),
  });
  if (!res.ok) throw new HttpError(502, "exchange_failed", "Oura rejected the token request.");
  const json = await res.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
  if (!json.access_token || !json.refresh_token) throw new HttpError(502, "exchange_failed", "Oura returned no token pair.");
  // Missing refresh scope preserves the last grant. A new optional grant
  // requires explicit confirmation by Oura, even if requested in the app.
  // The optional scope from older redirects is a fallback only. It cannot
  // add permissions beyond the request or contradict a narrower token grant.
  const fallback = body.grant_type === "refresh_token" ? allowed : redirectScope ?? OURA_SCOPE;
  const granted = new Set((json.scope ?? fallback).split(/\s+/));
  const scope = allowed.split(/\s+/).filter(name => granted.has(name)).join(" ");
  return {
    access_token: json.access_token, refresh_token: json.refresh_token,
    expires_at: new Date(Date.now() + (json.expires_in ?? 3600) * 1000).toISOString(), scope,
  };
}
/** `userId` is the signed-in account. The state must be its own, and one of this service. */
export async function completeOura(admin: SupabaseClient, args: { state: string; code: string; userId: string; redirectScope?: string }, deps: TokenDeps = {}): Promise<{ sourceId: string }> {
  const now = deps.now ?? new Date(), { userId } = args;
  const data = must(await admin.from("oauth_states").update({ consumed_at: now.toISOString() })
    .eq("state_hash", toBytea(hashToken(args.state))).eq("provider", "oura").eq("user_id", userId).is("consumed_at", null).gt("expires_at", now.toISOString())
    .select("user_id").maybeSingle(), "could not consume the oauth state");
  if (!data) throw new HttpError(400, "bad_state", "Unknown, used or expired state.");
  const selected = args.state.split(".").slice(2);
  const tokens = await exchange({ grant_type: "authorization_code", code: args.code, redirect_uri: env("OURA_REDIRECT_URI") },
    deps.fetchFn ?? fetch, requestScope(selected.includes("spo2"), selected.includes("workout")), args.redirectScope);
  // Reuse active-first (else newest revoked) source: no unique index backs (user_id, kind).
  const existing = must(await admin.from("health_sources").select("id").eq("user_id", userId).eq("kind", "oura")
    .order("revoked_at", { ascending: false, nullsFirst: true }).order("created_at", { ascending: false })
    .limit(1).maybeSingle(), "could not read the Oura source") as { id: string } | null;
  const fields = { device_label: "Oura", oauth: sealOauth(tokens), revoked_at: null };
  const stored = must(existing
    ? await admin.from("health_sources").update(fields).eq("id", existing.id).eq("user_id", userId).select("id").single()
    : await admin.from("health_sources").insert({ user_id: userId, kind: "oura", ...fields }).select("id").single(),
  "could not store the Oura source") as { id: string };
  return { sourceId: stored.id };
}
const storedOauth = async (admin: SupabaseClient, source: OuraSourceRow): Promise<string | null> =>
  (must(await admin.from("health_sources").select("oauth").eq("id", source.id).eq("user_id", source.user_id)
    .is("revoked_at", null).maybeSingle(), "could not read the Oura tokens") as { oauth: string | null } | null)?.oauth ?? null;
/** CAS-store rotated tokens; retry once because Oura has already invalidated the old refresh token. */
async function storeRotated(admin: SupabaseClient, source: OuraSourceRow, expected: string, sealed: string): Promise<boolean> {
  for (let i = 0; i < 2; i += 1) {
    const { data, error } = await admin.from("health_sources").update({ oauth: sealed }).eq("id", source.id).eq("oauth", expected).select("id");
    if (!error) return Array.isArray(data) && data.length > 0;
  }
  throw new HttpError(500, "token_store_failed", "could not store the rotated Oura tokens");
}
async function rotate(admin: SupabaseClient, source: OuraSourceRow, expected: string, deps: TokenDeps): Promise<string> {
  const previous = openOauth(expected);
  const rotated = await exchange({ grant_type: "refresh_token", refresh_token: previous.refresh_token },
    deps.fetchFn ?? fetch, previous.scope ?? OURA_SCOPE);
  if (await storeRotated(admin, source, expected, sealOauth(rotated))) return rotated.access_token;
  const winner = await storedOauth(admin, source);
  if (!winner || winner === expected) throw new HttpError(409, "not_connected", "The Oura source changed during a token refresh.");
  return openOauth(winner).access_token;
}
/** Returns a usable access token, rotating within 5 min of expiry or when `force` is set after a 401. */
export async function accessTokenFor(admin: SupabaseClient, source: OuraSourceRow, deps: TokenDeps & { force?: boolean } = {}): Promise<string> {
  if (!source.oauth) throw new HttpError(400, "not_connected", "This source has no Oura tokens.");
  if (deps.force) {
    const stored = await storedOauth(admin, source);
    if (!stored) throw new HttpError(400, "not_connected", "This source has no Oura tokens.");
    return stored !== source.oauth ? openOauth(stored).access_token : rotate(admin, source, stored, deps);
  }
  const current = openOauth(source.oauth);
  if (Date.parse(current.expires_at) - (deps.now ?? new Date()).getTime() > 300_000) return current.access_token;
  return rotate(admin, source, source.oauth, deps);
}
export async function pullTwoDays(admin: SupabaseClient, source: OuraSourceRow, today: string, deps: { fetchFn?: typeof fetch } = {}): Promise<{ inserted: number; updated: number; skipped: number }> {
  return (await pullWindow(admin, source, { ...deps, today })).counts;
}

export async function syncOuraMonth(admin: SupabaseClient, userId: string, preview: boolean, deps: TokenDeps = {}) {
  const source = must(await admin.from("health_sources").select("id,user_id,oauth")
    .eq("user_id", userId).eq("kind", "oura").is("revoked_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle(), "could not read the Oura source") as OuraSourceRow | null;
  if (!source?.oauth || source.user_id !== userId) throw new HttpError(409, "not_connected", "Connect Oura first.");
  return pullWindow(admin, source, { ...deps, preview });
}

async function pullWindow(admin: SupabaseClient, source: OuraSourceRow, deps: TokenDeps & { today?: string; preview?: boolean }) {
  const token = await accessTokenFor(admin, source, { fetchFn: deps.fetchFn });
  const current = { ...source, oauth: await storedOauth(admin, source) };
  if (!current.oauth) throw new HttpError(409, "not_connected", "Connect Oura first.");
  let inFlight: Promise<string> | null = null;
  const opts = { accessToken: token, fetchFn: deps.fetchFn, refresh: () => (inFlight ??= accessTokenFor(admin, current, { fetchFn: deps.fetchFn, force: true })) };
  const rawZone = await readAccountZone(admin, source.user_id);
  const zone = isIanaTimeZone(rawZone) ? rawZone : (console.warn(`oura: no account zone; dating samples by ${ACCOUNT_DAY_LAST_RESORT_ZONE} (last resort)`), ACCOUNT_DAY_LAST_RESORT_ZONE);
  const today = deps.today ?? localDateOf((deps.now ?? new Date()).toISOString(), zone);
  // The extra boundary date covers sleep that starts the previous evening.
  const params = { start_date: addDays(today, deps.today ? -2 : -30), end_date: deps.today ?? addDays(today, 1) };
  const [activity, readiness, sleep] = await Promise.all([
    ouraGet("daily_activity", params, opts), ouraGet("daily_readiness", params, opts), ouraGet("sleep", params, opts),
  ]);
  const mainSamples = [
    ...activity.data.flatMap(ouraActivityToSamples),
    ...readiness.data.flatMap((d) => ouraReadinessToSamples(d, zone)),
    ...sleep.data.flatMap((d) => ouraSleepToSamples(d, zone)),
  ];
  let partial = false;
  // A 401 during the main sync may have rotated or narrowed the grant.
  const extraOauth = inFlight ? await storedOauth(admin, source) : current.oauth;
  const grant = extraOauth ? openOauth(extraOauth) : null;
  const has = new Set(grant?.scope?.split(/\s+/));
  const extra = async (path: string) => {
    // Oura v2 lists no separate stress or resilience scope. Some accounts
    // have daily access but cannot read these two additional collections.
    const optionalDaily = path === "daily_stress" || path === "daily_resilience";
    if (!grant || (optionalDaily && !has.has("daily"))) return [];
    try { return (await ouraGet(path, params, { fetchFn: deps.fetchFn, accessToken: grant.access_token })).data; }
    catch (error) {
      if (!(optionalDaily && error instanceof OuraRequestError && error.status === 403)) partial = true;
      return [];
    }
  };
  const [scores, oxygen, stress, resilience, workouts] = await Promise.all([
    extra("daily_sleep"), has.has("spo2") ? extra("daily_spo2") : [],
    extra("daily_stress"), extra("daily_resilience"), has.has("workout") ? extra("workout") : [],
  ]);
  const readings = ringNights({ activity: activity.data, sleep: sleep.data, readiness: readiness.data, scores, oxygen, stress, resilience, workouts },
    addDays(today, deps.today ? -2 : -29), today, zone);
  const samples = [...mainSamples, ...ringSamples(readings)];
  const nights = deps.preview ? readings : [];
  if (!await storedOauth(admin, source)) throw new HttpError(409, "not_connected", "Connect Oura first.");
  if (!samples.length) return { counts: { inserted: 0, updated: 0, skipped: 0 }, nights, partial };
  const hash = createHash("sha256").update(JSON.stringify(samples), "utf8").digest();
  const ev = first(must(await admin.rpc("health_ingest_event", {
    p_user_id: source.user_id, p_source_id: source.id, p_payload_hash: `\\x${hash.toString("hex")}`, p_status: "applied",
  }), "could not record the pull event") as { id: string } | { id: string }[] | null);
  if (!ev) throw new HttpError(500, "internal", "could not record the pull event");
  const c = first(must(await admin.rpc("health_ingest_apply", {
    p_user_id: source.user_id, p_source_id: source.id, p_event_id: ev.id, p_samples: samples,
  }), "could not apply the pulled samples") as { accepted: number; updated: number; skipped: number } | { accepted: number; updated: number; skipped: number }[] | null);
  if (!c) throw new HttpError(500, "internal", "could not confirm the pulled samples");
  return { counts: { inserted: c.accepted, updated: c.updated, skipped: c.skipped }, nights, partial };
}
