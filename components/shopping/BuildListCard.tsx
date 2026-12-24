"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Sheet from "@/components/Sheet";
import BuildFlow, { type BuildFlowPorts, type DeckLoad } from "@/components/shopping/build/BuildFlow";
import { dateInZone } from "@/components/shopping/root-helpers";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { getRevision } from "@/lib/db/catalog-cache";
import { AccountChanged, currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { listFavorites } from "@/lib/favorites-client";
import type { Food } from "@/lib/foods";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { componentRuleMark, currentEligibleView } from "@/lib/foods/rule-marks";
import { loadTaste } from "@/lib/foods/taste-client";
import { listRecipes } from "@/lib/recipes-client";
import { acceptShopping, addManualShoppingLine, createShoppingPeriod, listPantry, previewShopping } from "@/lib/shopping-client";
import { buildCandidates, type CandidateInput } from "@/lib/shopping/build-candidates";
import type { MealCard } from "@/lib/shopping/build-flow";
import { rankCandidates } from "@/lib/shopping/build-rank-client";
import { defaultShoppingDraft, type ShoppingDraft } from "@/lib/shopping/contracts";
import { pantryAmountCounts } from "@/lib/shopping/focus";
import { renameShoppingPeriod } from "@/lib/shopping/list-client";
import type { ShoppingPreviewResult } from "@/lib/shopping/preview-contract";
import { loadStore } from "@/lib/store";
import { allRows } from "@/lib/sync/idb";
import { cookingEffortFromDietPrefs } from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";

const LazyBuildFlow = dynamic(() => import("@/components/shopping/build/BuildFlow"), {
  ssr: false, loading: () => <p role="status" className="m-0 text-caption text-muted">Opening Dash builder…</p>,
});
export const mealCountOf = (s: Pick<Settings, "mealsPerDay">) =>
  typeof s.mealsPerDay === "number" && Number.isInteger(s.mealsPerDay) ? Math.min(6, Math.max(1, s.mealsPerDay)) : 3;
export function listLocale(id: string): string | null {
  try { return window.localStorage.getItem(`shopping-location:${id}`)?.trim().slice(0, 80).trim() || null; } catch { return null; }
}
export function buildDraft(settings: Settings, accountId: string): ShoppingDraft {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const eff = cookingEffortFromDietPrefs(settings.dietPrefs);
  return { ...defaultShoppingDraft(dateInZone(tz), tz), locale: listLocale(accountId),
    mealCoverage: Array.from({ length: mealCountOf(settings) }, (_, i) => `meal-${i + 1}`),
    effort: eff === "none" || eff === "minimal" ? eff : "standard" };
}
const settle = async <T,>(w: Promise<T>, fb: T): Promise<T> => {
  try { return await w; } catch (e) { if (e instanceof AccountChanged) throw e; return fb; }
};
const namesByRef = (foods: Record<string, Food>, id: string) => {
  const refs = readPrefRefCache(id); const out = new Map<string, string>();
  for (const f of Object.values(foods)) {
    const r = refs[f.id]; if (r?.userRefId) out.set(r.userRefId, f.name); if (r?.catalogRefId) out.set(r.catalogRefId, f.name);
  }
  return out;
};
async function itemNames(items: unknown, byRef: Map<string, string>, acct: AccountHandle) {
  if (!Array.isArray(items)) return { names: [] as string[], unnamed: 0 };
  const names: string[] = []; let unnamed = 0;
  for (const i of items as Record<string, unknown>[]) {
    const direct = typeof i?.name === "string" && i.name.trim() ? i.name
      : typeof i?.food_ref_id === "string" ? byRef.get(i.food_ref_id) : undefined;
    if (direct) { names.push(direct); continue; }
    const rev = typeof i?.food_revision_id === "number" ? await settle(getRevision(i.food_revision_id, acct), undefined) : undefined;
    if (rev?.description) names.push(rev.description); else unnamed += 1;
  }
  return { names, unnamed };
}
export async function loadDeck(account: AccountHandle): Promise<DeckLoad> {
  const { foods, settings } = loadStore(); const all = Object.values(foods);
  const [favs, taste, recipes, meals, pantry, elig] = await Promise.all([
    settle(listFavorites(), []), loadTaste({ account }), settle(listRecipes(), []),
    settle(allRows(account, "favorites_meals"), []), settle(listPantry(), []),
    settle(loadEligibleLocalFoodIds(account, foods).then((s) => s as ReadonlySet<string> | undefined), undefined),
  ]);
  const view = currentEligibleView(foods, settings, elig); const byRef = namesByRef(foods, account.userId);
  const mealNames = await Promise.all((meals as Record<string, unknown>[]).filter((r) => !r.deleted_at)
    .map((r) => itemNames(r.items, byRef, account)));
  const recNames = await Promise.all(recipes.map((r) => itemNames(r.items, byRef, account)));
  const toSrc = (ns: string[], source: CandidateInput["source"]) =>
    ns.map((name) => ({ name, source, ruleMark: componentRuleMark({ name }, foods, view) }));
  const built = buildCandidates({
    avoid: all.filter((f) => f.status === "avoid").map((f) => f.name), pantry: pantry.filter((i) => pantryAmountCounts(i.confirmedGrams)).map((i) => i.name), listed: [],
    sources: [
      ...toSrc(all.filter((f) => f.status === "eats").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((f) => f.name), "favored"),
      ...toSrc(favs.filter((r) => r.kind === "food").map((r) => r.name), "starred"),
      ...(taste.status === "ok" ? taste.items : []).map((r) => ({ name: r.name, source: "eaten" as const, ruleMark: null })),
      ...toSrc(mealNames.flatMap((r) => r.names), "meal"), ...toSrc(recNames.flatMap((r) => r.names), "recipe"),
    ],
  });
  const ranked = await rankCandidates(built.candidates, { account });
  return { cards: ranked.items, leftOutByRules: built.leftOutByRules, total: built.total,
    unnamed: [...mealNames, ...recNames].reduce((s, r) => s + r.unnamed, 0), provenance: ranked.provenance };
}
export function mealCards(preview: ShoppingPreviewResult): MealCard[] {
  const num = (snap: ShoppingPreviewResult["choices"][number]["nutritionSnapshot"], k: string) =>
    snap?.[k] && snap[k].status !== "unknown" && typeof snap[k].value === "number" && Number.isFinite(snap[k].value)
      ? snap[k].value : null;
  return preview.choices.map((c) => ({
    key: `${c.localDate}|${c.slotId}|${c.recipeId}`, recipeId: c.recipeId, name: c.recipeName, date: c.localDate,
    slotId: c.slotId, kcal: num(c.nutritionSnapshot, "kcal"), proteinG: num(c.nutritionSnapshot, "protein"),
  })).sort((a, b) => a.date.localeCompare(b.date) || a.slotId.localeCompare(b.slotId));
}
export const portsFor = (account: AccountHandle): BuildFlowPorts => ({
  loadDeck: () => loadDeck(account),
  preview: async (input) => {
    const a = await previewShopping(input, null, account);
    if (a.blockingIssues.length) throw new Error(a.blockingIssues[0]);
    return { previewId: a.previewId, cards: mealCards(a) };
  },
  save: {
    accept: async (pId, rId) => { const s = await acceptShopping(pId, rId, account); return { period: s.period, lines: s.lines }; },
    create: (d, rId) => createShoppingPeriod(d, rId, account),
    rename: (id, t, rev, rId) => renameShoppingPeriod(id, t, rev, rId, account),
    addLine: (id, n, rId) => addManualShoppingLine(id, n, rId, account), newId: () => crypto.randomUUID(),
  },
});

/** Entry card and host for the account-scoped BuildFlow stepper (inline or modal hero sheet). */
export default function BuildListCard({ variant = "default", secondaryAction }: {
  variant?: "default" | "hero"; secondaryAction?: ReactNode;
} = {}) {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [open, setOpen] = useState(false); const [run, setRun] = useState(0); const [savedNote, setSavedNote] = useState(false);
  useEffect(() => {
    const reset = (next: AccountHandle | null) => { setAccount(next); setOpen(false); setSavedNote(false); };
    const ready = onAccountReady(reset); const gone = onAccountGone(() => reset(null));
    return () => { ready(); gone(); };
  }, []);
  const closeFlow = useRef<(() => void) | null>(null);
  const settings = loadStore().settings;
  const ports = useMemo(() => (account ? portsFor(account) : null), [account]);
  if (!account || !ports) return null;
  const start = () => { setSavedNote(false); setRun((v) => v + 1); setOpen(true); };
  const flowProps = { accountId: account.userId, countryCode: settings.countryCode ?? null,
    mealCount: mealCountOf(settings), initialDraft: buildDraft(settings, account.userId), ports,
    onClose: () => setOpen(false), onSaved: () => { setOpen(false); setSavedNote(true); } };
  const hero = variant === "hero";
  if (!hero && open) {
    return <CardFrame as="section" size="md" title="Have AI build my list"><BuildFlow key={run} {...flowProps} /></CardFrame>;
  }
  return <>
    <CardFrame as="section" tone="olive" size="md" className={hero ? "shop-plan-hero" : undefined}
      title={hero ? "Build my list" : "Have AI build my list"}
      meta={savedNote ? (hero ? "List saved. It's open in your List tab." : "List saved. It's open below.")
        : hero ? "Budget, foods, meals, and stores — one step at a time." : "Pick foods and meals, yes or no."}
      footer={hero ? <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={start}>Have Dash build my list</Button>{secondaryAction}</div>
        : <Button variant="tertiary" onClick={start}>Start</Button>} />
    {hero && open && <Sheet title="Have Dash build my list" subtitle="One step at a time. Nothing is saved until the last step."
      onClose={() => (closeFlow.current ?? flowProps.onClose)()}><LazyBuildFlow key={run} {...flowProps} closeRef={closeFlow} /></Sheet>}
  </>;
}
