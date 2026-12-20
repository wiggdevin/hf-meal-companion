import { mod10CheckDigit, toGtin14 } from "@/lib/search/gtin";
export { toGtin14 as normalizeGtin } from "@/lib/search/gtin";

export function gtinCheckDigit(body13: string): number {
  if (!/^[0-9]{13}$/.test(body13)) throw new RangeError("gtinCheckDigit needs exactly 13 digits");
  return mod10CheckDigit(body13);
}
export const isGtin = (raw: string): boolean => toGtin14(raw) !== null;
export function providerCode(gtin14: string): string {
  const significant = gtin14.replace(/^0+/, "");
  return significant.length <= 13 ? significant.padStart(13, "0") : gtin14;
}
