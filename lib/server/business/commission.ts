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
  status: "pending" | "available";
  /** The same number for all movements of one payment, one refund or one dispute. */
  source: number;
  grossMinor: number;
  taxMinor: number;
  /** Epoch ms. */
  at: number;
};

export type Commission = {
  /** A payment within the agreement still stands, at least in part. */
  converted: boolean;
  /** Within the hold period, or not yet settled at the provider. */
  pendingMinor: number;
  /** Past the hold period. Still goes down when the payment is refunded later. */
  clearedMinor: number;
};

type Total = { gross: number; tax: number; at: number; settled: boolean };

/** One entry per payment, refund or dispute, so that one that was undone adds up to nothing. The oldest first. */
function perSource(movements: readonly ReferralMovement[]): Total[] {
  const totals = new Map<number, Total>();
  for (const m of movements) {
    const t = totals.get(m.source) ?? { gross: 0, tax: 0, at: m.at, settled: true };
    totals.set(m.source, {
      gross: t.gross + m.grossMinor, tax: t.tax + m.taxMinor, at: Math.min(t.at, m.at), settled: t.settled && m.status === "available",
    });
  }
  return [...totals.values()].sort((a, b) => a.at - b.at);
}

/**
 * The commission of one referral as of `asOf` (epoch ms). Pass only movements from before that moment.
 *
 * A stored refund does not say which payment it belongs to, only which customer. It is taken from the newest
 * payment before it that still has money left, then from the one before that. The share is taken from the payment
 * without its tax, and rounded down for each payment.
 */
export function commissionOf(terms: ReferralTerms, movements: readonly ReferralMovement[], asOf: number): Commission {
  const payments = perSource(movements.filter((m) => m.kind === "charge")).filter((p) => p.gross > 0).map((p) => ({ ...p, left: p.gross }));
  for (const back of perSource(movements.filter((m) => m.kind !== "charge"))) {
    let open = Math.max(0, 0 - back.gross);
    for (const payment of payments.filter((p) => p.at <= back.at).reverse()) {
      const taken = Math.min(open, payment.left);
      payment.left -= taken;
      open -= taken;
    }
  }

  const out: Commission = { converted: false, pendingMinor: 0, clearedMinor: 0 };
  for (const { gross, tax, left, at, settled } of payments) {
    if (left === 0 || at >= terms.validUntil) continue;
    out.converted = true;
    // BigInt, because three amounts multiplied can pass the largest safe integer.
    const share = Number(BigInt(left) * BigInt(gross - tax) * BigInt(terms.rateBps) / (BigInt(gross) * BigInt(10_000)));
    if (settled && at + terms.holdDays * DAY_MS <= asOf) out.clearedMinor += share;
    else out.pendingMinor += share;
  }
  return out;
}
