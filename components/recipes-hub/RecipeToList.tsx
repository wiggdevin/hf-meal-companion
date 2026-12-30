"use client";
import { useEffect, useRef, useState } from "react";
import type { RecipeSwaps } from "@/components/recipes-hub/IngredientSwap";
import Button from "@/components/ui/Button";
import { AccountChanged, accountHandle, isCurrent } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { localAvoidMark, phoneRulesKey, RECIPE_RECHECK_MARK, useRecipeRuleInputs, useShownRecipeRuleMark } from "@/lib/recipes/recipe-freshness";
import { localToday } from "@/lib/shopping/labels";

export const LIST_FAILED = "Couldn't add to your shopping list. Check your connection and try again.";
export const LIST_SWAPS_UNCHECKED = "Your swaps could not be checked against your food rules, so nothing was added.";
export const LIST_AVOID_CHANGED = "Your Avoid list changed, so nothing was added. Tap Add again.";
export const LIST_RECHECK = "Your food rules changed. Search again, then add these ingredients.";

type Retry = { names: string[]; ids: string[]; added: number; already: number; over: number };
/** `sig` ties a result to the ingredients it was about; null holds whatever is wanted now. */
type Outcome = { sig: string | null; text: string; error: boolean; retry?: Retry };

// The quick-add planner reads typed text, where a comma ends a food. An ingredient name keeps its own commas.
const hold = (name: string) => name.replace(/,/g, "\uE000").replace(/;/g, "\uE001");
const release = (name: string) => name.replace(/\uE000/g, ",").replace(/\uE001/g, ";");

function report({ added, already, over }: Omit<Retry, "names" | "ids">, failed: readonly string[]): string {
  return [
    added ? `Added ${added} to your shopping list.` : "",
    already ? (added || failed.length ? `${already} already on it.` : `${already === 1 ? "It is" : `All ${already} are`} already on your shopping list.`) : "",
    failed.length ? `Couldn't add: ${failed.join("; ")}.` : "",
    over ? `${over} more not added. Up to 20 go at a time.` : "",
  ].filter(Boolean).join(" ");
}

export default function RecipeToList({ recipe, checked, swaps }: { recipe: RecipeCandidate; checked: readonly number[]; swaps: RecipeSwaps }) {
  useRecipeRuleInputs();
  // Asked without ingredients: an Avoid mark would otherwise hide that the recipe was judged under old rules.
  const stale = useShownRecipeRuleMark({ ...recipe, ingredients: [] }) === RECIPE_RECHECK_MARK;
  // A block the server judged cannot be traced to one ingredient, so the whole recipe stays off the list.
  const blocked = recipe.ruleMark?.verdict === "blocked" || recipe.eligibility.status === "blocked";
  // What a pending add reads just before it writes.
  const latest = useRef({ stale, blocked });
  useEffect(() => { latest.current = { stale, blocked }; });
  const [busy, setBusy] = useState(false), [outcome, setOutcome] = useState<Outcome | null>(null);
  const lock = useRef(false);
  if (recipe.source.rightsKind === "link_only" || blocked) return null;

  const needed = recipe.ingredients.filter((item) => item.required && !checked.includes(item.seq)).sort((a, b) => a.seq - b.seq)
    .map((item) => swaps.swaps.find((s) => s.seq === item.seq) ?? item);
  const wanted = needed.filter((line) => !localAvoidMark([line])).map((line) => line.name);
  const held = needed.length - wanted.length;
  if (!needed.length) return null;
  const sig = JSON.stringify(wanted);
  const current = outcome && (outcome.sig === null || outcome.sig === sig) ? outcome : null;
  const retry = current?.retry;

  async function add() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setOutcome(null);
    try {
      const account = accountHandle(), rulesAtTap = phoneRulesKey();
      if (swaps.swaps.length) {
        const checkedSwaps = await swaps.recheck();
        if (!checkedSwaps || checkedSwaps.cleared) { setOutcome({ sig: null, text: LIST_SWAPS_UNCHECKED, error: true }); return; }
      }
      const [client, { planQuickAdd, quickAddParts }, { currentShoppingPeriod }] = await Promise.all([
        import("@/lib/shopping-client"), import("@/lib/shopping/quick-add"), import("@/lib/shopping/current"),
      ]);
      const today = localToday();
      let send = retry;
      if (!send) {
        const period = currentShoppingPeriod(await client.listShoppingPeriods(today, today, account), today);
        const snapshot = period ? await client.getShoppingPeriod(period.id, account) : null;
        // Half a list cannot say what is already on it.
        if (snapshot?.readComplete === false) throw new Error("partial list");
        const text = wanted.map(hold).join(",");
        const all = planQuickAdd(text);
        const fresh = planQuickAdd(text, (snapshot?.lines ?? []).filter((l) => !l.checked).map((l) => ({ ...l, name: hold(l.name) })));
        const count = (plan: typeof all) => plan.items.length + quickAddParts(plan.rest).length;
        const names = fresh.items.map(release);
        send = { names, ids: names.map(() => crypto.randomUUID()), added: 0, already: count(all) - count(fresh), over: quickAddParts(fresh.rest).length };
      }
      if (!isCurrent(account)) return;
      // Food rules can change while the swaps and the list are being read.
      if (latest.current.stale || latest.current.blocked || phoneRulesKey() !== rulesAtTap) { setOutcome({ sig: null, text: LIST_RECHECK, error: true }); return; }
      if (JSON.stringify(needed.filter((line) => !localAvoidMark([line])).map((line) => line.name)) !== sig) { setOutcome({ sig: null, text: LIST_AVOID_CHANGED, error: true }); return; }
      const result = send.names.length
        ? await client.addToCurrentShoppingList(send.names, today, Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", send.ids, account)
        : { lines: [], failed: [] as string[] };
      // Every line that came back is on the list: a retry answers "not created" for one that had already landed.
      const totals = { added: send.added + result.lines.length, already: send.already, over: send.over };
      const failed = result.failed;
      setOutcome({
        sig, text: report(totals, failed), error: failed.length > 0,
        ...(failed.length ? { retry: { ...totals, names: failed, ids: failed.map((name) => send.ids[send.names.indexOf(name)]) } } : {}),
      });
    } catch (error) {
      if (!(error instanceof AccountChanged)) {
        const soon = error instanceof Error && error.message.startsWith("Shopping is coming soon");
        setOutcome({ sig, text: soon ? error.message : LIST_FAILED, error: true, ...(retry ? { retry } : {}) });
      }
    } finally { lock.current = false; setBusy(false); }
  }

  return <div className="flex flex-col gap-1 pt-2">
    {!stale && wanted.length > 0 && <Button block status={busy ? "pending" : undefined} onClick={() => void add()}>
      {retry ? `Retry ${retry.names.length} not added` : `Add ${wanted.length} to shopping list`}
    </Button>}
    {stale && current?.text !== LIST_RECHECK && <p className="m-0 text-caption text-graphite">{LIST_RECHECK}</p>}
    {held > 0 && <p className="m-0 text-tiny text-muted">{held} left out: on your Avoid list.</p>}
    <p aria-live="polite" className="m-0 break-words text-caption text-graphite empty:sr-only">{current && !current.error ? current.text : ""}</p>
    {current?.error && <p role="alert" className="m-0 break-words text-caption text-graphite">{current.text}</p>}
  </div>;
}
