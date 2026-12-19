/** Duplicate-entry fingerprint (contracts §4.1, frozen bytes; floor-bucketed by 15 min and 5 g). */
export type FingerprintInput = {
  localDate: string; slot: string; eatenAt: string;
  items: { canonicalFoodId: string; grams: number | null; qty?: number; unit?: string }[];
};

export function fingerprintSource(input: FingerprintInput): string {
  const epoch = Date.parse(input.eatenAt);
  if (Number.isNaN(epoch)) throw new TypeError(`entryFingerprint: eatenAt is not a date (${input.eatenAt})`);
  const bucket = Math.floor(epoch / 1000 / 900);
  const items = input.items.map((i) => (i.grams === null
    ? `${i.canonicalFoodId}:u${i.qty ?? "?"}${i.unit ?? ""}`
    : `${i.canonicalFoodId}:${Math.floor(i.grams / 5) * 5}`)).sort();
  return `${input.localDate}|${input.slot}|${bucket}|${items.join(",")}`;
}

export async function entryFingerprint(input: FingerprintInput): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprintSource(input)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
