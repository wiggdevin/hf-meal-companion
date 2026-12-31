"use client";

import { useEffect, useRef, useState } from "react";
import Sheet, { Pill } from "@/components/Sheet";
import { addCatalogFood } from "@/components/add-food/catalog-food";
import { SourceTag, useFavoritesFirst, useRulesRound } from "@/components/CatalogSearch";
import AutoHeight from "@/components/add-food/AutoHeight";
import Button from "@/components/ui/Button";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import WorkingLine from "@/components/WorkingLine";
import SearchField from "@/components/ui/SearchField";
import VerdictTags from "@/components/ui/VerdictTags";
import { PlusIcon } from "@/components/ui/icons";
import { createSearchController, toRows, type CatalogRow } from "@/lib/catalog-client";
import { rowServingLine } from "@/lib/catalog/serving";
import { accountHandle, assertCurrent, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { dbFood } from "@/lib/food-db";
import { adoptBundledFood, bundledFoodUserId } from "@/lib/foods/adopt-client";
import { sameBaseName } from "@/lib/foods/base-name";
import { inferFoodRole } from "@/lib/foods/role";
import { isSameFood } from "@/lib/foods/same-food";
import { bannedReason, ROLE_LABELS, slugify, UNIT_LABELS, type Food, type FoodRole, type FoodUnit } from "@/lib/foods";

const UNITS: FoodUnit[] = ["oz", "cup", "tbsp", "whole", "pouch", "can", "g"];
const TRAY = "overflow-hidden rounded-2xl bg-field elev-0";
const ROW_META = "text-tiny font-normal text-muted";
const SECTION_LABEL = "text-tiny font-normal text-graphite";
const FIELD = "text-body font-medium text-charcoal";

export type FoodSearch = { words: string };
export const reAddedFood = (prior: Food | undefined, seed: Food, now: string, status: "eats" | "avoid" = "eats"): Food =>
  ({ ...(prior ?? seed), status, updatedAt: now });
const findSame = (existing: Record<string, Food>, food: Food) => Object.values(existing).find((f) => isSameFood(f, food));
/** An Avoid mark goes by the name up to a comma, so it holds each food of that name. */
const avoidedName = (existing: Record<string, Food>, name: string) =>
  Object.values(existing).find((f) => f.status === "avoid" && sameBaseName(f.name, name));

export async function addBundledRow(
  row: CatalogRow, existing: Record<string, Food>, h: AccountHandle, targetStatus: "eats" | "avoid" = "eats",
): Promise<Food> {
  if (!row.offlineFoodId) throw new Error("This food is unavailable.");
  const now = new Date().toISOString();
  if (row.offlineSource === "mine") {
    const prior = existing[row.offlineFoodId];
    if (!prior) throw new Error("This food is no longer in your list.");
    assertCurrent(h); return reAddedFood(prior, prior, now, targetStatus);
  }
  const source = dbFood(row.offlineFoodId);
  if (!source) throw new Error("This built-in food is unavailable.");
  const [id, legacyId] = await Promise.all([bundledFoodUserId(row.offlineFoodId, h.userId), bundledFoodUserId(row.offlineFoodId)]);
  assertCurrent(h);
  const protein = source.per100g.protein / 100, carbs = source.per100g.carbs / 100, fat = source.per100g.fat / 100, kcal = source.per100g.kcal;
  const seed: Food = {
    id, name: source.name, role: inferFoodRole(source.name, { protein, carbs, fat }), unit: "g", perUnit: { protein, carbs, fat },
    ...(Number.isFinite(kcal) && kcal >= 0 ? { kcalPerUnit: kcal / 100 } : {}), status: "eats", updatedAt: now,
  };
  const prior = existing[id] ?? existing[legacyId] ?? findSame(existing, seed);
  if (prior) return reAddedFood(prior, prior, now, targetStatus);
  if (!await adoptBundledFood(row.offlineFoodId, { account: h })) throw new Error("Could not add this built-in food. Check your connection and try again.");
  assertCurrent(h);
  return reAddedFood(prior, seed, now, targetStatus);
}

export default function AddFoodSheet({
  existing, onAdd, onClose, startCustom = false, search, initialRole = "protein", targetStatus = "eats",
}: {
  existing: Record<string, Food>; onAdd: (food: Food) => void | Promise<string | void>; onClose: () => void;
  startCustom?: boolean; search?: FoodSearch; initialRole?: FoodRole; targetStatus?: "eats" | "avoid";
}) {
  const [query, setQuery] = useState(search?.words ?? "");
  const [custom, setCustom] = useState(startCustom);
  const [form, setForm] = useState({ name: "", role: initialRole, unit: "oz" as FoodUnit, protein: "", carbs: "", fat: "" });
  const [customState, setCustomState] = useState<{ error: string | null; saving: boolean }>({ error: null, saving: false });
  const [searchState, setSearchState] = useState<{ results: CatalogRow[]; searching: boolean; error: string | null; saveError: string | null; savingKey: string | null; confirmAvoid: string | null }>({
    results: [], searching: Boolean(search?.words.trim()), error: null, saveError: null, savingKey: null, confirmAvoid: null,
  });
  const [taken, setTaken] = useState(search);
  const customAdded = useRef(false);
  const controller = useRef(createSearchController());
  const mounted = useRef(false);
  const rows = useFavoritesFirst(existing)(searchState.results), round = useRulesRound();

  useEffect(() => { customAdded.current = false; }, [form]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  if (search && search !== taken) {
    setTaken(search);
    const typed = (form.name.trim() !== "" && form.name.trim() !== query.trim()) || [form.protein, form.carbs, form.fat].some((v) => v.trim());
    if (custom && !typed) setCustom(false);
    if (search.words !== query) {
      setQuery(search.words);
      setSearchState((s) => ({ ...s, searching: Boolean(search.words.trim()), results: [], error: null, confirmAvoid: null }));
    }
  }

  useEffect(() => {
    const sc = controller.current; let live = true;
    if (!query.trim()) return undefined;
    const h = currentAccountOrNull();
    void sc.search(query, { mine: existing, discover: true, ...(h ? { account: h } : {}) }).then(
      (res) => { if (live && res !== null && (!h || isCurrent(h))) setSearchState((s) => ({ ...s, results: toRows(res), searching: false })); },
      () => {
        if (!live || (h && !isCurrent(h))) return;
        setSearchState((s) => ({ ...s, results: [], error: "Search could not finish. Try again or use Something else below.", searching: false }));
      },
    );
    return () => { live = false; sc.cancel(); };
  }, [query, existing, round]);

  async function addRow(row: CatalogRow) {
    if (searchState.savingKey) return;
    const prior = row.catalogFoodId === null ? undefined : Object.values(existing).find((f) => f.catalogFoodId === row.catalogFoodId);
    const avoided = prior?.status === "avoid" || avoidedName(existing, row.description) !== undefined;
    if (targetStatus === "eats" && avoided && searchState.confirmAvoid !== row.key) {
      setSearchState((s) => ({ ...s, confirmAvoid: row.key })); return;
    }
    let h: AccountHandle;
    try { h = accountHandle(); } catch { setSearchState((s) => ({ ...s, saveError: "Sign in to add a food." })); return; }
    setSearchState((s) => ({ ...s, savingKey: row.key, saveError: null }));
    try {
      const food = prior ? reAddedFood(prior, prior, new Date().toISOString(), targetStatus)
        : row.offline ? await addBundledRow(row, existing, h, targetStatus)
          : row.catalogFoodId !== null && row.revisionId !== null ? await addCatalogFood(row.catalogFoodId, row.revisionId, targetStatus) : null;
      assertCurrent(h); if (!food) throw new Error("This food is unavailable.");
      if (mounted.current) onAdd(reAddedFood(existing[food.id], food, new Date().toISOString(), targetStatus));
    } catch (e) {
      if (mounted.current && isCurrent(h)) setSearchState((s) => ({ ...s, saveError: e instanceof Error ? e.message : "Could not add that food. Try again." }));
    } finally { if (mounted.current && isCurrent(h)) setSearchState((s) => ({ ...s, savingKey: null })); }
  }

  const num = (s: string) => Math.max(0, Number(s) || 0);
  const roleMacro = form.role === "protein" ? num(form.protein) : form.role === "carb" ? num(form.carbs) : num(form.fat);
  const banned = form.name.trim().length > 1 ? bannedReason(form.name) : null;
  const canSave = form.name.trim().length > 1 && roleMacro > 0 && !banned;

  function saveCustom() {
    if (customAdded.current) return;
    const slug = slugify(form.name); if (!slug) return;
    const name = form.name.trim(), avoided = avoidedName(existing, name);
    if (targetStatus === "eats" && avoided && searchState.confirmAvoid !== `custom:${avoided.id}`) {
      setSearchState((s) => ({ ...s, confirmAvoid: `custom:${avoided.id}` })); return;
    }
    const now = new Date().toISOString(); customAdded.current = true; setCustomState((s) => ({ ...s, error: null }));
    const [protein, carbs, fat] = [num(form.protein), num(form.carbs), num(form.fat)];
    // The saved row gets its id from this one: the same food typed again finds its row, and another food of the name gets its own.
    const others = Object.values(existing).filter((f) => slugify(f.name) === slug).length;
    const seed: Food = { id: [slug, form.unit, protein, carbs, fat, ...(others ? [others] : [])].join("-").replace(/[.+]/g, "p"),
      name, role: form.role, unit: form.unit, perUnit: { protein, carbs, fat }, status: "eats", updatedAt: now };
    const added = onAdd(reAddedFood(findSame(existing, seed), seed, now, targetStatus));
    if (!(added instanceof Promise)) return;
    setCustomState((s) => ({ ...s, saving: true }));
    void added.then((refusal) => {
      if (!mounted.current) return;
      if (typeof refusal === "string") { customAdded.current = false; setCustomState({ saving: false, error: refusal }); }
      else setCustomState((s) => ({ ...s, saving: false }));
    }, () => { if (mounted.current) { customAdded.current = false; setCustomState({ saving: false, error: "That did not log. Try again." }); } });
  }

  if (custom) {
    const customAvoid = searchState.confirmAvoid?.startsWith("custom:");
    return (
      <Sheet title="Something else" subtitle="Numbers per one serving, straight off the label." onClose={onClose} footer={
        <div className="flex flex-col gap-2.5">
          <Button variant="primary" size="lg" block disabled={!canSave || customState.saving} onClick={saveCustom}>
            {customAvoid ? "Add back to Favorites" : "Add to my foods"}
          </Button>
          <WorkingLine active={customState.saving} step="commit" />
          {customState.error && <Notice tone="error" title={customState.error} />}
          {customAvoid && <p className={`m-0 ${ROW_META}`}>This food is on Avoid. Add it back to Eats?</p>}
          <Button variant="tertiary" block onClick={() => setCustom(false)}>Back to the list</Button>
        </div>
      }>
        <div className="flex flex-col gap-4 px-0.5">
          <label className="flex flex-col gap-1.5">
            <span className={`pl-1.5 ${SECTION_LABEL}`}>Food name</span>
            <input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} aria-label="Food name"
              placeholder="Name, e.g. Cod" className={`well h-12 w-full px-4 ${FIELD}`} />
          </label>
          {banned && <p role="alert" className={`m-0 px-3.5 py-3 ${TRAY} text-tiny font-normal text-alert`}>{banned}</p>}
          <div className="flex flex-col gap-2.5"><span className={`pl-1.5 ${SECTION_LABEL}`}>It is mostly</span>
            <div className="flex flex-wrap gap-2">
              {(["protein", "carb", "fat"] as FoodRole[]).map((r) => (
                <Pill key={r} active={form.role === r} onClick={() => setForm((f) => ({ ...f, role: r }))}>{ROLE_LABELS[r]}</Pill>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2.5"><span className={`pl-1.5 ${SECTION_LABEL}`}>One serving is</span>
            <div className="flex flex-wrap gap-2">
              {UNITS.map((u) => (
                <Pill key={u} active={form.unit === u} onClick={() => setForm((f) => ({ ...f, unit: u }))}>1 {UNIT_LABELS[u]}</Pill>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {([["Protein g", "protein"], ["Carbs g", "carbs"], ["Fat g", "fat"]] as const).map(([label, key]) => (
              <label key={key} className="flex flex-col gap-1.5">
                <span className={`pl-1.5 ${SECTION_LABEL}`}>{label}</span>
                <input inputMode="decimal" value={form[key]} placeholder="0" className={`well h-11 w-full px-3 tabular-nums ${FIELD}`}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
              </label>
            ))}
          </div>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="Add a food" subtitle="Search the catalog, then add a food to your list." onClose={onClose}
      footer={<Button variant="tertiary" block onClick={() => { setForm((f) => ({ ...f, name: query.trim() })); setCustom(true); }}>Something else…</Button>}>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className={`pl-1.5 ${SECTION_LABEL}`}>Search foods</span>
          <SearchField size="lg" value={query} label="Search foods" placeholder="Search" data-autofocus
            onValueChange={(next) => {
              setQuery(next);
              setSearchState((s) => ({ ...s, searching: Boolean(next.trim()), error: null, confirmAvoid: null, results: next.trim() ? s.results : [] }));
            }} />
        </label>
        <AutoHeight className="min-h-72"><div className="flex flex-col gap-2">
          {searchState.searching && <p className={`m-0 px-1.5 py-2 ${ROW_META}`}>Searching…</p>}
          {!searchState.searching && !searchState.error && query.trim() && !rows.length && <Notice tone="neutral" title="Nothing matches. Use “Something else” below." />}
          {searchState.error && <Notice tone="error" title={searchState.error} />}
          {searchState.saveError && <Notice tone="error" title={searchState.saveError} />}
          {searchState.confirmAvoid && !searchState.confirmAvoid.startsWith("custom:") && (
            <p className={`m-0 px-1.5 py-2 ${ROW_META}`}>This food is on Avoid. Select it again to add it back to Eats.</p>
          )}
          {rows.length > 0 && <div className={TRAY}>
            {rows.map((row, index) => (
              <button key={row.key} type="button" onClick={() => void addRow(row)} disabled={searchState.savingKey !== null}
                className={`tap flex min-h-14 w-full items-center gap-3 px-3.5 py-2.5 text-left disabled:opacity-40 ${index > 0 ? "border-t border-hairline" : ""}`}>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-caption font-normal">{row.description}</span>
                  <span className={`flex min-w-0 items-center gap-1.5 ${ROW_META}`}>
                    <SourceTag tile={row.sourceTile} />
                    <span className="truncate tabular-nums"><KcalText text={[rowServingLine(row, existing), row.brand].filter(Boolean).join(" · ")} /></span>
                    <VerdictTags offPlan={row.offPlan} unverified={row.unverified} />
                  </span>
                </span>
                <span className="chip-on flex size-9 shrink-0 items-center justify-center rounded-full" aria-hidden="true"><PlusIcon /></span>
              </button>
            ))}
          </div>}
        </div></AutoHeight>
      </div>
    </Sheet>
  );
}
