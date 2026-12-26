/** The matcher as the tests ask it: a product or none. */
import { findProduct, type Found } from "@/lib/shopping/kroger/pick";
import { avoidedOn, avoidWords } from "@/lib/shopping/kroger/words";

export const findFood = (...args: Parameters<typeof findProduct>): Found | null => { const hit = findProduct(...args); return hit === "blocked" ? null : hit; };
export const avoidedAs = (names: readonly string[], label: string) => avoidedOn(label, avoidWords(names));
