"use client";

import { useEffect, useState } from "react";
import GlassSelect from "@/components/ui/GlassSelect";
import SearchField from "@/components/ui/SearchField";
import RuleMark from "@/components/ui/RuleMark";
import { listFavorites } from "@/lib/favorites-client";
import { FOOD_DB, searchFoods } from "@/lib/food-db";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { identityKey } from "@/lib/shopping/aggregate";
import { SOURCE_LABEL } from "@/lib/shopping/labels";
import type { IngredientIdentity, PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { worseRuleMark } from "@/lib/rule-mark";
import type { RuleMark as RuleMarkValue } from "@/lib/types";

type IngredientOption = { name: string; identity: IngredientIdentity; source: "favorite" | "list" | "pantry" | "search"; ruleMark?: RuleMarkValue | null };
const dbByName = new Map(FOOD_DB.map((f) => [f.name.toLowerCase(), f]));
const dbIdentity = (id: string, purchaseState: IngredientIdentity["purchaseState"] = "raw"): IngredientIdentity =>
  ({ foodRefId: null, foodDbId: id, catalogFoodRevisionId: null, purchaseState, variantKey: purchaseState });

export function favoriteIngredientOption(row: { kind: string; name: string; foodRefId?: string; revisionId?: number | null }): IngredientOption | null {
  if (row.kind !== "food" || row.name === "Saved food") return null;
  const db = dbByName.get(row.name.toLowerCase());
  if (db) return { name: row.name, identity: dbIdentity(db.id), source: "favorite" };
  if (!row.foodRefId) return null;
  return { name: row.name, identity: { foodRefId: row.foodRefId, foodDbId: null, catalogFoodRevisionId: row.revisionId ?? null, purchaseState: "as_purchased", variantKey: "as_purchased" }, source: "favorite" };
}

export default function ShoppingIngredientPicker({ lines, pantry, selected, onChange }: {
  lines: ShoppingLine[]; pantry: PantryItem[]; selected: IngredientIdentity[]; onChange: (next: IngredientIdentity[]) => void;
}) {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [favorites, setFavorites] = useState<IngredientOption[]>([]);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<IngredientIdentity["purchaseState"]>("raw");
  const [error, setError] = useState(false);

  useEffect(() => {
    const reset = (next: AccountHandle | null) => { setAccount(next); setFavorites([]); setQuery(""); setState("raw"); setError(false); };
    const ready = onAccountReady(reset);
    const gone = onAccountGone(() => reset(null));
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!account) return;
    let live = true;
    void listFavorites().then((rows) => {
      if (live && currentAccountOrNull()?.epoch === account.epoch) {
        setFavorites(rows.flatMap((r) => { const opt = favoriteIngredientOption(r); return opt ? [opt] : []; })); setError(false);
      }
    }).catch(() => { if (live && currentAccountOrNull()?.epoch === account.epoch) setError(true); });
    return () => { live = false; };
  }, [account]);

  const current: IngredientOption[] = lines.flatMap((l) => (l.identity ? [{ name: l.name, identity: l.identity, source: "list" as const, ruleMark: l.ruleMark ?? null }] : []));
  // A photo item can have no food id. The planner cannot use it, and the preview refuses the whole basket with it.
  const stocked: IngredientOption[] = pantry.flatMap((i) => (i.confirmedGrams !== null && i.confirmedGrams > 0 && (i.identity.foodRefId || i.identity.foodDbId) ? [{ name: i.name, identity: i.identity, source: "pantry" as const, ruleMark: i.ruleMark ?? null }] : []));
  const searched: IngredientOption[] = query.trim()
    ? searchFoods(query.trim(), {}, 12).filter((h) => h.source === "db").map((h) => ({ name: h.name, identity: dbIdentity(h.id, state), source: "search" })) : [];
  const unique = new Map<string, IngredientOption>();
  for (const opt of [...current, ...stocked, ...favorites, ...searched]) {
    const key = identityKey(opt.identity);
    const kept = unique.get(key);
    unique.set(key, kept ? { ...kept, ruleMark: worseRuleMark(kept.ruleMark, opt.ruleMark) } : opt);
  }
  const selectedKeys = new Set(selected.map(identityKey));

  return <section className="shell" aria-label="Choose plan ingredients"><div className="surface flex flex-col gap-3 p-4">
    <h2 className="m-0 text-base font-semibold">Choose ingredients for this plan</h2>
    <p className="ground-muted m-0 text-sm">Favorites, the current list and confirmed pantry are suggestions. Selecting one does not say you own it.</p>
    <label className="flex flex-col gap-1 text-sm">Search foods
      <SearchField value={query} onValueChange={setQuery} label="Search foods" placeholder="e.g. chicken, rice" /></label>
    {query && <div className="flex flex-col gap-1 text-sm">Purchase state
      <GlassSelect aria-label="Purchase state" value={state} onChange={(v) => setState(v as IngredientIdentity["purchaseState"])}
        options={[{ value: "raw", label: "Raw" }, { value: "as_purchased", label: "As purchased" }, { value: "cooked", label: "Cooked" }, { value: "ready_to_eat", label: "Ready to eat" }]} />
    </div>}
    {error && <p role="alert" className="m-0 text-sm text-alert">Favorites could not load. You can still search foods.</p>}
    {[...unique].map(([key, opt]) => <label key={key} className="flex min-h-11 items-center gap-3 text-sm">
      <input type="checkbox" checked={selectedKeys.has(key)}
        onChange={(e) => onChange(e.target.checked ? [...selected.filter((i) => identityKey(i) !== key), opt.identity] : selected.filter((i) => identityKey(i) !== key))} />
      <span className="min-w-0">{opt.name} <span className="ground-muted">· {SOURCE_LABEL[opt.source] ?? opt.source}</span>
        {opt.ruleMark && <> <RuleMark mark={opt.ruleMark} variant="tag" className="align-middle" /></>}</span>
    </label>)}
    {query && !searched.length && <p className="ground-muted m-0 text-sm">No food matched. Try another name.</p>}
  </div></section>;
}
