/** GS1 GTIN-14 normalization with mod-10 check digit validation (shared with `lib/barcode/gtin.ts`). */
const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

export function mod10CheckDigit(body13: string): number {
  let sum = 0;
  for (let i = 0; i < 13; i += 1) sum += Number(body13[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

export function toGtin14(raw: string): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (!GTIN_LENGTHS.has(digits.length)) return null;
  const padded = digits.padStart(14, "0");
  return /^0{14}$/.test(padded) || mod10CheckDigit(padded.slice(0, 13)) !== Number(padded[13]) ? null : padded;
}
