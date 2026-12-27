import "server-only";
// The one check for callers of /api/ops/v1/*. Each capability has a key of its own, so a leaked key opens one route.
import { createHash, timingSafeEqual } from "node:crypto";
import { membershipEnabled } from "@/lib/billing/config";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";

const KEY_VARIABLE = {
  "commerce.read": "OPS_KEY_COMMERCE",
  "funnel.read": "OPS_KEY_FUNNEL",
  "cases.read": "OPS_KEY_CASES",
  "cases.reply": "OPS_KEY_CASE_REPLY",
  "release.read": "OPS_KEY_RELEASE",
  "partners.read": "OPS_KEY_PARTNERS",
} as const;
export type OpsCapability = keyof typeof KEY_VARIABLE;
export type OpsEnv = Readonly<Record<string, string | undefined>>;

const CAPABILITIES = Object.keys(KEY_VARIABLE) as OpsCapability[];
/** Secrets of other doors. A key that repeats one of them would open that door too. */
const OTHER_SECRETS = ["CRON_SECRET", "OPS_METRICS_TOKEN"];
const KEY_SHAPE = /^[\x21-\x7e]{32,512}$/;

const valueOf = (variable: string, env: OpsEnv): string => env[variable]?.trim() ?? "";

/** The key of one capability, or null when it is unset, malformed or used in more than one place. */
function keyFor(capability: OpsCapability, env: OpsEnv): string | null {
  const variable = KEY_VARIABLE[capability];
  const key = valueOf(variable, env);
  if (key === "") return null;
  const others = [...CAPABILITIES.map((c) => KEY_VARIABLE[c]), ...OTHER_SECRETS].filter((v) => v !== variable);
  const shared = others.some((v) => valueOf(v, env) === key);
  if (!shared && KEY_SHAPE.test(key)) return key;
  console.error("ops key refused by configuration", { variable, reason: shared ? "shared" : "malformed" });
  return null;
}

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();
const same = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));

function bearer(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

/**
 * Returns only when the caller holds the key of this capability. Otherwise throws:
 * 404 when membership is off or the capability has no usable key (before any query),
 * 403 for the key of another capability, 401 for everything else, 429 after ten refusals a minute.
 */
export async function requireOpsKey(req: Request, capability: OpsCapability, env: OpsEnv = process.env): Promise<void> {
  const expected = membershipEnabled(env) ? keyFor(capability, env) : null;
  if (expected === null) throw new HttpError(404, "not_found", "No such route.");
  const given = bearer(req);
  if (same(given, expected)) return;
  await enforceRateLimit(`ops-key-bad:ip:${requestIp(req)}`, 10, 60);
  const other = CAPABILITIES.some((c) => {
    const key = c === capability ? null : keyFor(c, env);
    return key !== null && same(given, key);
  });
  throw other ? new HttpError(403, "wrong_capability", "This key is for another route.")
    : new HttpError(401, "unauthorized", "Unauthorized");
}
