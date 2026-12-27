import "server-only";
// What a partner has earned from one referral. Pure: the same payments always give the same amount, so nothing
// is stored, nothing can be counted twice, and nothing here pays anybody.

const DAY_MS = 24 * 60 * 60_000;

/** The terms that were agreed when the account came, not those of today. */
export type ReferralTerms = {
  /** The partner's share in hundredths of a percent. */
  rateBps: number;
  /** How long a payment has to stand before its commission counts as cleared. */
  holdDays: number;
  /** Epoch ms. A payment from this moment on earns nothing. */
  validUntil: number;
};

/** A stored money movement. Amounts are signed minor units: a refund or a dispute is negative, a won dispute positive. */
export type ReferralMovement = {
  kind: "charge" | "refund" | "dispute";
  /** The same number for a payment and everything that was given back of it. Null when that is not known. */
  payment: number | null;
  grossMinor: number;
  taxMinor: number;
  /** Epoch ms. */
  at: number;
  /** Epoch ms: when the provider makes the money available. Null when it has not said. */
  availableAt: number | null;
};

export type Commission = {
  /** A payment within the agreement still stands, at least in part. */
  converted: boolean;
  /** Within the hold period, not yet available at the provider, or held back. */
  pendingMinor: number;
  /** Past the hold period. Still goes down when the payment is refunded later. */
  clearedMinor: number;
};

const sum = (all: readonly ReferralMovement[], field: "grossMinor" | "taxMinor") => all.reduce((total, m) => total + m[field], 0);

/** What is left of one payment without its tax. The provider names no tax for a dispute, so it takes the payment's own share. */
function leftOf(charges: readonly ReferralMovement[], back: readonly ReferralMovement[]): number {
  const gross = sum(charges, "grossMinor"), tax = sum(charges, "taxMinor");
  if (gross <= 0) return 0;
  const [disputes, refunds] = [back.filter((m) => m.kind === "dispute"), back.filter((m) => m.kind !== "dispute")];
  const disputed = sum(disputes, "grossMinor");
  const grossLeft = gross + sum(refunds, "grossMinor") + disputed;
  const taxLeft = tax + sum(refunds, "taxMinor") + Math.round((disputed * tax) / gross);
  return grossLeft > 0 ? Math.max(0, grossLeft - taxLeft) : 0;
}

/**
 * The commission of one account that came at `referredAt`, as of `asOf` (epoch ms). Pass every movement of the
 * account from before `asOf`. The share is rounded down for each payment.
 *
 * Money that went back is taken from its own payment. When that one is not known, nothing of this account is
 * cleared until it is: a guess could clear money that was given back.
 */
export function commissionOf(
  terms: ReferralTerms, referredAt: number, movements: readonly ReferralMovement[], asOf: number,
): Commission {
  const isCharge = (m: ReferralMovement) => m.kind === "charge";
  const paid = new Set(movements.filter(isCharge).map((m) => m.payment));
  const held = movements.some((m) => m.payment === null || !paid.has(m.payment));

  const out: Commission = { converted: false, pendingMinor: 0, clearedMinor: 0 };
  for (const payment of paid) {
    const charges = movements.filter((m) => isCharge(m) && m.payment === payment);
    const at = Math.min(...charges.map((m) => m.at));
    if (at < referredAt || at >= terms.validUntil) continue;
    const left = leftOf(charges, movements.filter((m) => !isCharge(m) && m.payment === payment));
    if (left === 0) continue;
    out.converted = true;
    // BigInt, because the product can pass the largest safe integer.
    const share = Number(BigInt(left) * BigInt(terms.rateBps) / BigInt(10_000));
    const available = charges.every((m) => m.availableAt !== null && m.availableAt <= asOf);
    if (!held && available && at + terms.holdDays * DAY_MS <= asOf) out.clearedMinor += share;
    else out.pendingMinor += share;
  }
  return out;
}
