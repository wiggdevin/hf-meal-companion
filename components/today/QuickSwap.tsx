"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import type { SlotUndoState } from "@/lib/coach/apply-shared";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { useRecipeRuleInputs } from "@/lib/recipes/recipe-freshness";
import { quickMeals } from "@/lib/shopping/week/quick-meals";
import { changeMeal, readSwaps, revertMeal, type QuickChoice } from "@/lib/today/quick-swap";
import type { SlotId } from "@/lib/types";

type Preview = Awaited<ReturnType<typeof readSwaps>>;
type Props = { account: AccountHandle; date: string; onSaved: () => void; version: string };
const failure = (error: unknown) => error instanceof Error ? error.message : "Couldn’t check the meal. Try again.";

function Prep({ choice, date, slot }: { choice: QuickChoice; date: string; slot: SlotId }) {
  const [dish] = quickMeals(choice.components.map((c, i) => ({
    ...c, mealKey: date + ":" + slot, role: c.role === "free" ? null : c.role, mark: null,
    of: { localDate: date, slotId: slot, recipeId: null, recipeRevisionId: null, ingredientSeq: i + 1 },
  })));
  return <details className="my-1">
    <summary className="tap cursor-pointer py-3 font-medium">{dish ? "Portions & prep" : "Portions"}</summary>
    <ul className="mb-2 list-disc pl-5">{choice.components.map((c, i) =>
      <li key={i}>{c.qty} {c.unit} · {c.name}</li>)}</ul>
    {dish && <>
      <strong>{dish.title}</strong>
      <p className="my-1">Start with fully cooked or ready-to-eat foods. Reheat leftovers to 165°F (74°C).</p>
      <ol className="list-decimal pl-5">{dish.steps.map(step => <li className="mb-1" key={step}>{step}</li>)}</ol>
    </>}
  </details>;
}

export default function QuickSwap({ account, date, onSaved, version }: Props) {
  const ruleKey = useRecipeRuleInputs();
  const [attempt, retry] = useState(0), [wanted, choose] = useState("");
  const [result, set] = useState<{ key: string; preview?: Preview; error?: string } | null>(null);
  const [token, keep] = useState<SlotUndoState | null>(null);
  const [message, say] = useState(""), [busy, wait] = useState(false);
  const lock = useRef(false);
  const key = JSON.stringify([date, version, ruleKey, attempt]);
  const refresh = () => retry(n => n + 1);
  useEffect(() => {
    let live = true;
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", visible);
    void readSwaps(account, date).then(preview => {
      if (live && isCurrent(account)) set({ key, preview });
    }).catch(e => {
      if (live && isCurrent(account)) set({ key, error: failure(e) });
    });
    return () => { live = false; document.removeEventListener("visibilitychange", visible); };
  }, [key, account, date]);
  const current = result?.key === key ? result : null;
  const preview = current?.preview;
  const slot = preview?.slots.find(o => o.slot === wanted) ?? preview?.slots[0];

  async function save(choice?: QuickChoice) {
    if (lock.current || !isCurrent(account)) return;
    lock.current = true; wait(true);
    try {
      if (!choice && token) {
        await revertMeal(account, token);
        if (!isCurrent(account)) return;
        keep(null); say("Your previous meal is back.");
      } else if (choice && preview && slot) {
        const saved = await changeMeal(account, date, preview.stamp, slot.slot, choice);
        if (!isCurrent(account)) return;
        keep(saved); say("Saved " + choice.name + " for " + slot.label + ".");
      } else return;
      onSaved();
    } catch (error) {
      if (isCurrent(account)) say(failure(error));
    } finally {
      lock.current = false;
      if (isCurrent(account)) { wait(false); refresh(); }
    }
  }
  return <div className="flex min-w-0 flex-col gap-2">
    {message && <div className="flex flex-wrap items-center justify-between gap-1">
      <span role="status">{message}</span>
      {token && <Button disabled={busy} variant="quiet" onClick={() => void save()}>Undo meal swap</Button>}
    </div>}
    {!current && <p role="status">Checking your foods and saved recipes…</p>}
    {current?.error && <><p role="status">{current.error}</p><Button onClick={refresh}>Refresh options</Button></>}
    {preview && !slot && <p>No swaps fit the remaining meals. Meals already eaten and catalog recipes stay in place.
      {" "}<Link href="/foods" className="underline">Review foods</Link></p>}
    {preview && slot && <>
      <label className="flex flex-col gap-1 font-medium">Replace a planned meal
        <select className="min-h-11 w-full max-w-full rounded-xl border border-hairline bg-surface px-2 text-body-md"
          disabled={busy} value={slot.slot} onChange={e => choose(e.target.value)}>
          {preview.slots.map(o => <option key={o.slot} value={o.slot}>{o.label} · {o.name}</option>)}
        </select>
      </label>
      <p className="text-muted">Estimates for one portion. Swapping changes this meal only and leaves it unlogged.</p>
      {slot.choices.map((c, index) => <article key={c.id} className="border-t border-hairline py-2">
        <span className="text-muted">{c.source} · About {Math.max(1, c.minutes)} min</span>
        <h3 className="m-0 text-body-md font-semibold">{c.name}</h3>
        <p>{Math.round(c.macros.kcal)} kcal · {Math.round(c.macros.protein)} g protein · {Math.round(c.macros.carbs)} g carbs · {Math.round(c.macros.fat)} g fat</p>
        <Prep date={date} slot={slot.slot} choice={c} />
        <Button disabled={busy} block variant={index === 0 ? "primary" : "quiet"} aria-label={"Swap to " + c.name}
          onClick={() => void save(c)}>Use this meal</Button>
      </article>)}
    </>}
  </div>;
}
