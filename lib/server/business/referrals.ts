import "server-only";
// Which partner's link brought a new account, and what each partner has earned in total.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { acceptsProviderMode, membershipEnabled, type BillingEnv } from "@/lib/billing/config";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { commissionOf, type ReferralTerms } from "@/lib/server/business/commission";

/** `/pricing?partner=<short name>` */
export const PARTNER_PARAM = "partner";
/** A smaller group could point at a person. */
export const SMALLEST_GROUP = 10;
const WRITE_TIMEOUT_MS = 2_000;
const READ_TIMEOUT_MS = 8_000;

export type PartnerEnv = BillingEnv & { PARTNER_TERMS?: string };
/** Small letters, digits and hyphens: no address or phone number fits. */
const word = z.string().max(64).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
const termsOf = {
  rateBps: z.int().min(0).max(10_000), holdDays: z.int().min(1).max(365), validUntil: z.int().positive().max(8.64e15),
};
const Terms = z.array(z.strictObject({ partnerRef: word, agreementRef: word, ...termsOf })).max(500)
  .refine((all) => new Set(all.map((t) => t.partnerRef)).size === all.length);
export type PartnerTerms = ReferralTerms & { partnerRef: string; agreementRef: string };

/** The terms this partner has now, or null: unknown, expired, or a configuration that cannot be read as a whole. */
export function partnerTerms(partner: unknown, env: PartnerEnv, now: number): PartnerTerms | null {
  const text = env.PARTNER_TERMS?.trim() ?? "";
  if (text === "" || !word.safeParse(partner).success) return null;
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* refused below */ }
  const all = Terms.safeParse(json);
  if (!all.success) {
    console.error("partner terms refused by configuration", { variable: "PARTNER_TERMS" });
    return null;
  }
  return all.data.find((t) => t.partnerRef === partner && now < t.validUntil) ?? null;
}

/**
 * Remembers the partner of a new account. For a public page: `partner` is the value of PARTNER_PARAM as it came,
 * `userId` comes from the session and never from the request. The database keeps the first partner only, and
 * takes no account that is older than a day or was ever a customer.
 *
 * Never throws and never holds a page back for long. Does nothing while membership is off.
 */
export async function recordReferral(
  referral: { partner: unknown; userId: string | null }, env: PartnerEnv = process.env, now: number = Date.now(),
): Promise<void> {
  if (!membershipEnabled(env) || referral.userId === null) return;
  const terms = partnerTerms(referral.partner, env, now);
  if (!terms) return;
  try {
    const { error } = await adminClient().rpc("partner_note_referral", {
      p_user_id: referral.userId, p_partner_ref: terms.partnerRef, p_agreement_ref: terms.agreementRef, p_rate_bps: terms.rateBps,
      p_hold_days: terms.holdDays, p_valid_until: new Date(terms.validUntil).toISOString(),
    }).abortSignal(AbortSignal.timeout(WRITE_TIMEOUT_MS));
    if (error) console.error("referral not written", { code: error.code });
  } catch (e) {
    console.error("referral not written", { error: e instanceof Error ? e.name : "unknown" });
  }
}

const at = z.iso.datetime({ offset: true });
const Referrals = z.array(z.strictObject({
  partner_ref: word, agreement_ref: word, rate_bps: termsOf.rateBps, hold_days: termsOf.holdDays, valid_until: at, referred_at: at,
  movements: z.array(z.strictObject({
    kind: z.enum(["charge", "refund", "dispute"]), payment: z.int().nullable(),
    // Every amount in the answer is in this currency, so another one refuses the whole answer.
    currency: z.literal("USD"), gross_minor: z.int(), tax_minor: z.int(), at, available_at: at.nullable(),
  })),
}));

export type PartnerTotalsV1 = {
  version: 1;
  mode: "test" | "live";
  /** The totals run from the beginning up to this moment: the start of the current month in UTC. */
  asOf: string;
  currency: "USD";
  /** Every number is null when fewer than SMALLEST_GROUP accounts stand behind it, zero included. */
  rows: {
    partnerRef: string; agreementRef: string; referrals: number | null; customers: number | null;
    pendingMinor: number | null; clearedMinor: number | null;
  }[];
  observedAt: string;
};

const unavailable = (code: string) => new HttpError(503, "partners_unavailable", "The totals are not available.", { cause: { code } });
const sum = (amounts: readonly number[]): number => amounts.reduce((total, amount) => total + amount, 0);

/**
 * Totals per partner and agreement. The end is fixed here and moves once a month: two answers from two days could
 * be subtracted from each other to see one payment.
 */
export async function readPartnerTotals(admin: SupabaseClient, now: Date, env: BillingEnv = process.env): Promise<PartnerTotalsV1> {
  const asOf = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const mode = acceptsProviderMode(true, env) ? "live" : "test";
  const { data, error } = await admin.rpc("partner_movements", { p_mode: mode, p_before: new Date(asOf).toISOString() })
    .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw unavailable(error.code || "no_answer");
  const referrals = Referrals.safeParse(data);
  if (!referrals.success) throw unavailable("unexpected_shape");

  const groups = new Map<string, { partnerRef: string; agreementRef: string; earned: ReturnType<typeof commissionOf>[] }>();
  for (const r of referrals.data) {
    const name = `${r.partner_ref} ${r.agreement_ref}`;
    const group = groups.get(name) ?? { partnerRef: r.partner_ref, agreementRef: r.agreement_ref, earned: [] };
    groups.set(name, group);
    group.earned.push(commissionOf({ rateBps: r.rate_bps, holdDays: r.hold_days, validUntil: Date.parse(r.valid_until) },
      Date.parse(r.referred_at),
      r.movements.map((m) => ({
        kind: m.kind, payment: m.payment, grossMinor: m.gross_minor, taxMinor: m.tax_minor, at: Date.parse(m.at),
        availableAt: m.available_at === null ? null : Date.parse(m.available_at),
      })), asOf));
  }
  const shown = (accounts: number, value: number) => (accounts >= SMALLEST_GROUP ? value : null);
  const amount = (all: readonly number[]) => shown(all.filter((n) => n > 0).length, sum(all));
  const rows = [...groups.values()].map(({ partnerRef, agreementRef, earned }) => {
    const customers = earned.filter((e) => e.converted).length;
    return {
      partnerRef, agreementRef, referrals: shown(earned.length, earned.length), customers: shown(customers, customers),
      pendingMinor: amount(earned.map((e) => e.pendingMinor)), clearedMinor: amount(earned.map((e) => e.clearedMinor)),
    };
  }).filter((row) => row.referrals !== null);
  const order = (row: (typeof rows)[number]) => `${row.partnerRef} ${row.agreementRef}`;
  rows.sort((a, b) => (order(a) < order(b) ? -1 : 1));
  return { version: 1, mode, asOf: new Date(asOf).toISOString(), currency: "USD", rows, observedAt: now.toISOString() };
}
