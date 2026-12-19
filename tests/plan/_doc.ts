import { vi } from "vitest";
import type { DocumentReadOutput } from "@/lib/ai/document";
import type { FoodHit } from "@/lib/coach/executors";
import type { DocumentRequest } from "@/lib/plan/document-types";
import type { MenuCandidate } from "@/lib/plan/photo-result";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { readDocument, type DocumentDeps } from "@/lib/server/plan-document";
import { inspire, type InspireDeps } from "@/lib/server/plan-inspire";
import { readyPlanEvidence } from "@/tests/helpers/plan-evidence";

export const MEDIA_PATH = "media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg";
export const ADMIN_STUB = {} as never;
export const CLIENT_STUB = {} as never;
export const SLOT_FIELDS = { localDate: "2026-10-05", slot: "meal-2", slotTime: "12:30", targetKcal: 600 } as const;
export const DOC_TEXT_REQ: DocumentRequest = { kind: "text", text: "Monday lunch: chicken 150 g", ...SLOT_FIELDS };
export const DOC_MODEL = { ai: true, source: "model", purpose: "documentToPlan" } as const;
export const EMPTY_DOC: DocumentReadOutput = { kind: "other", title: null, days: [], ingredients: [], menu: [] };
export const pdfBase64 = (body: string) => Buffer.from(`%PDF-1.4\n${body}`).toString("base64");
export const mockDocRead = (over: Partial<DocumentReadOutput> = {}) => vi.fn().mockResolvedValue({ ...EMPTY_DOC, ...over });
export const macrosAt = (kcal: number) => ({ kcal, protein: 30, carbs: 40, fat: 15 });
export const makeFoodHit = (name: string, over: Partial<FoodHit> = {}): FoodHit => ({
  foodRefId: `${name.replace(/\W/g, "")}-ref`.padEnd(8, "x"), name, brand: null, prefStatus: null,
  kcalPer100g: 100, proteinPer100g: 10, carbsPer100g: 10, fatPer100g: 2, catalogFoodRevisionId: 1,
  allergenTags: [], category: [], portionGrams: null, portionLabel: null, ...over,
});
export const makeMenuDish = (name: string, kcal: number, ingredients: string[], tip: string | null = null): MenuCandidate =>
  ({ name, ...macrosAt(kcal), tip, check: null, ingredients });
export function makeDocSearch(): DocumentDeps["searchFoods"] {
  const known: Record<string, FoodHit> = {
    "chicken breast": makeFoodHit("Chicken breast, roasted", { kcalPer100g: 165, proteinPer100g: 31 }),
    rice: makeFoodHit("Rice, white, cooked", { portionGrams: 158, portionLabel: "1 cup" }),
    eggs: makeFoodHit("Egg, whole, cooked", { portionGrams: 50, portionLabel: "1 large" }),
    "peanut butter": makeFoodHit("Peanut butter", { prefStatus: "avoid" }),
    oats: makeFoodHit("Oats", { portionGrams: 40, portionLabel: "1/2 cup" }),
  };
  return vi.fn(async (_u: string, q: string) => known[q.toLowerCase()] ? [known[q.toLowerCase()]] : []);
}
export const makeDocDeps = (generate: ReturnType<typeof vi.fn>, extra: DocumentDeps = {}): DocumentDeps => ({
  generate: generate as unknown as DocumentDeps["generate"], readPolicy: async () => EMPTY_PROFILE,
  searchFoods: makeDocSearch(), evidence: readyPlanEvidence(), ...extra,
});
export const runDoc = (req: DocumentRequest, deps: DocumentDeps) => readDocument(ADMIN_STUB, CLIENT_STUB, "u", req, deps);
export const runInspire = (req: Parameters<typeof inspire>[3], deps: InspireDeps) => inspire(ADMIN_STUB, CLIENT_STUB, "u", req, deps);
export const avoidMenuSearch = (avoided: Record<string, string>) => vi.fn(async (_u: string, q: string) => {
  const ref = avoided[q.toLowerCase()];
  return [{ foodRefId: ref ?? `${q}-ref`, name: q, brand: null, kcalPer100g: 100,
    prefStatus: ref ? "avoid" as const : null }];
});
export function stubPlanProviders(withGemini = false) {
  vi.stubEnv("OPENROUTER_ATTESTED", "1");
  if (withGemini) { vi.stubEnv("HEALTH_CONTEXT_PROVIDER", "gemini"); vi.stubEnv("GEMINI_BILLING_ATTESTED", "1"); }
}
export const postJson = (path: string, body: unknown, ip = "1.1.1.1") => new Request(`https://app.test${path}`, {
  method: "POST", headers: { "content-type": "application/json", "x-real-ip": ip }, body: JSON.stringify(body),
});
export function mockMaybeSingleClient(getResult: () => { data: unknown; error: unknown }) {
  const eq = vi.fn(() => chain);
  const chain = { select: () => chain, eq, maybeSingle: async () => getResult() };
  return { client: { from: vi.fn(() => chain) } as never, eq };
}
