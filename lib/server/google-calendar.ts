import "server-only";
/** The connection to Google Calendar. The permission it asks for shows when a person is busy, and never what, where or with whom.
 *  It is bound to the browser that asked: the answer of Google counts only for the account that is signed in there. */
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OauthTokens } from "@/lib/health/contract";
import { HttpError } from "@/lib/server/auth";
import { sealOauth } from "@/lib/server/crypto";
import { openOauthAnyKey } from "@/lib/server/health-tokens";
import { hashToken, toBytea } from "@/lib/server/tokens";

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.freebusy";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const PROVIDER = "google_calendar", BUDGET_MS = 8_000, STATE_MS = 600_000;
type Env = Record<string, string | undefined>;
type Deps = { fetchFn?: typeof fetch; now?: Date };
export type CalendarStatus = { configured: boolean; connected: boolean; lost: boolean };

export const calendarConfigured = (env: Env = process.env): boolean =>
  Boolean(env.GOOGLE_CALENDAR_CLIENT_ID && env.GOOGLE_CALENDAR_CLIENT_SECRET && env.GOOGLE_CALENDAR_REDIRECT_URI && env.HEALTH_TOKEN_KEY);
export function assertCalendar(): void { if (!calendarConfigured()) throw new HttpError(404, "calendar_off", "A calendar cannot be connected yet."); }
const env = (name: string) => process.env[name] ?? "";
const failed = (what: string) => new HttpError(500, "internal", `The calendar connection could not be ${what}.`);

/** Sends a form to Google. The answer is read by the caller; its text is never logged, because it can hold a token. */
export const askGoogle = (url: string, form: Record<string, string>, fetchFn: typeof fetch = fetch): Promise<Response> => fetchFn(url, {
  method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(BUDGET_MS),
  headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString(),
}).catch(() => { throw new HttpError(502, "calendar_unavailable", "Google did not answer. Try again."); });
export const clientForm = () => ({ client_id: env("GOOGLE_CALENDAR_CLIENT_ID"), client_secret: env("GOOGLE_CALENDAR_CLIENT_SECRET") });
export const expiresAt = (seconds: unknown, now: Date): string => new Date(now.getTime() + (typeof seconds === "number" && seconds > 0 ? seconds : 3600) * 1000).toISOString();

/** The page of Google that asks the person. `returnTo` is a path of this app, checked by the route. */
export async function startCalendar(admin: SupabaseClient, userId: string, returnTo: string, now = new Date()): Promise<{ url: string }> {
  const state = `${randomBytes(32).toString("base64url")}.${Buffer.from(returnTo).toString("base64url")}`;
  const { error } = await admin.from("oauth_states").insert({ state_hash: toBytea(hashToken(state)), provider: PROVIDER, user_id: userId, expires_at: new Date(now.getTime() + STATE_MS).toISOString() });
  if (error) throw failed("started");
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: env("GOOGLE_CALENDAR_CLIENT_ID"), redirect_uri: env("GOOGLE_CALENDAR_REDIRECT_URI"), response_type: "code", scope: CALENDAR_SCOPE, state,
    access_type: "offline", prompt: "consent", include_granted_scopes: "false",
  })}` };
}

/** `userId` is who is signed in where Google sent the person back. A state that another account started counts for nobody. */
export async function completeCalendar(admin: SupabaseClient, { state, code, userId }: { state: string; code: string; userId: string }, { fetchFn, now = new Date() }: Deps = {}): Promise<void> {
  const used = await admin.from("oauth_states").update({ consumed_at: now.toISOString() }).eq("state_hash", toBytea(hashToken(state))).eq("provider", PROVIDER).eq("user_id", userId)
    .is("consumed_at", null).gt("expires_at", now.toISOString()).select("user_id").maybeSingle();
  if (used.error) throw failed("read");
  if (!used.data) throw new HttpError(400, "bad_state", "That link was used before, or it is too old. Start again.");
  const res = await askGoogle(TOKEN_URL, { ...clientForm(), grant_type: "authorization_code", code, redirect_uri: env("GOOGLE_CALENDAR_REDIRECT_URI") }, fetchFn);
  const body = await res.json().catch(() => null) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown } | null;
  if (!res.ok || typeof body?.access_token !== "string" || typeof body.refresh_token !== "string") throw new HttpError(502, "exchange_failed", "Google did not finish the connection. Try again.");
  // A person can leave the box of the permission empty and still go on.
  if (typeof body.scope !== "string" || !body.scope.split(" ").includes(CALENDAR_SCOPE)) throw new HttpError(400, "not_allowed", "Google was not allowed to show when you are busy.");
  const tokens: OauthTokens = { access_token: body.access_token, refresh_token: body.refresh_token, expires_at: expiresAt(body.expires_in, now), scope: body.scope };
  const { error } = await admin.from("calendar_connections").upsert({ user_id: userId, oauth: sealOauth(tokens), connected_at: now.toISOString(), lost_at: null }, { onConflict: "user_id" });
  if (error) throw failed("saved");
}

export async function readCalendarStatus(admin: SupabaseClient, userId: string): Promise<CalendarStatus> {
  if (!calendarConfigured()) return { configured: false, connected: false, lost: false };
  const { data, error } = await admin.from("calendar_connections").select("lost_at").eq("user_id", userId).maybeSingle();
  if (error) throw failed("read");
  return { configured: true, connected: data !== null, lost: Boolean((data as { lost_at: string | null } | null)?.lost_at) };
}

/** The app forgets the tokens in any case. `revoked`: Google confirmed that they no longer work, or did not know them any more. */
export async function disconnectCalendar(admin: SupabaseClient, userId: string, fetchFn?: typeof fetch): Promise<{ revoked: boolean }> {
  const { data, error } = await admin.from("calendar_connections").delete().eq("user_id", userId).select("oauth").maybeSingle();
  if (error) throw failed("removed");
  if (!data) return { revoked: true };
  try {
    const res = await askGoogle("https://oauth2.googleapis.com/revoke", { token: openOauthAnyKey((data as { oauth: string }).oauth).refresh_token }, fetchFn);
    return { revoked: res.ok || (res.status === 400 && (await res.json() as { error?: unknown }).error === "invalid_token") };
  }
  catch { return { revoked: false }; }
}
