"use client";
import Button from "@/components/ui/Button";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { defaultShoppingDraft, type ShoppingDraft } from "@/components/ShoppingControls";
import { errMsg } from "@/components/shopping/shared";
import { ruleMarkKey } from "@/lib/rule-mark";
import type { ShoppingSnapshot } from "@/lib/shopping-client";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import type { PantryItem, ShoppingPeriod } from "@/lib/shopping/types";
import { loadStore } from "@/lib/store";
import { cookingEffortFromDietPrefs } from "@/lib/sync/user-settings";
import type { RuleMark as RuleMarkValue } from "@/lib/types";

export const dateInZone = (tz: string) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date());
  const val = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
  return `${val("year")}-${val("month")}-${val("day")}`;
};
export function initialDraft(): ShoppingDraft {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const effort = cookingEffortFromDietPrefs(loadStore().settings.dietPrefs);
  return { ...defaultShoppingDraft(dateInZone(tz), tz), effort: effort === "none" || effort === "minimal" ? effort : "standard" };
}
export function draftFromPeriod(p: ShoppingPeriod): ShoppingDraft {
  const mealPeople = normalizeMealPeople(p.mealPeople);
  return { startDate: p.startDate, endDate: p.endDate, timezone: p.timezone, people: p.people,
    ...(mealPeople ? { mealPeople } : {}), mealCoverage: p.mealCoverage, mode: p.mode,
    ...(p.priceMode ? { priceMode: p.priceMode } : {}), effort: p.effort, maxActiveMinutes: p.maxActiveMinutes,
    variety: p.variety, budgetAmount: p.budgetAmount, currency: p.currency, locale: p.locale, lockMode: p.lockMode, title: p.title ?? null };
}
/** The list changed under an open planner: take what it says now, and keep only what the person changed since it was read. */
export function rebaseDraft(cur: ShoppingDraft, read: ShoppingDraft, next: ShoppingDraft): ShoppingDraft {
  // The database returns the keys of `mealPeople` in its own order.
  const text = (v: unknown) => JSON.stringify(v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v).sort() : v);
  const same = (a: ShoppingDraft, b: ShoppingDraft, k: string) => text(a[k as keyof ShoppingDraft]) === text(b[k as keyof ShoppingDraft]);
  const keys = Object.keys({ ...read, ...next, ...cur }), datesTyped = !same(cur, read, "startDate") || !same(cur, read, "endDate");
  const typed = keys.filter((k) => (k === "startDate" || k === "endDate" ? datesTyped : !same(cur, read, k)));
  const out = { ...next, ...Object.fromEntries(typed.map((k) => [k, cur[k as keyof ShoppingDraft]])) } as ShoppingDraft;
  return keys.every((k) => same(out, cur, k)) ? cur : out;
}
export function snapshotFingerprint(next: ShoppingSnapshot, stock: PantryItem[]): string {
  const ver = (rows: { id: string; revision: number; ruleMark?: RuleMarkValue | null }[]) =>
    rows.map((r) => `${r.id}:${r.revision}:${ruleMarkKey(r.ruleMark)}`).sort();
  return JSON.stringify([next.period?.id, next.period?.revision, next.period?.planRevision,
    ver(next.lines), ver(next.purchaseWindows ?? []), ver(stock)]);
}

export function BlankListFeedback({ enabled, disabled, problem, busy, onSave }: {
  enabled: boolean; disabled: boolean; busy: boolean; onSave: () => Promise<void>; problem?: string | null;
}) {
  const feedback = useActionFeedback();
  return <>
    {enabled && problem && <p className="m-0 text-tiny text-muted">{problem} Fix it in the Plan tab.</p>}
    {enabled && <Button disabled={disabled || feedback.controlProps.disabled} className={feedback.controlProps.className}
      data-feedback-state={feedback.controlProps["data-feedback-state"]} aria-busy={feedback.controlProps["aria-busy"]}
      onClick={() => void feedback.run(onSave, { kind: "commit", confirm: "notice",
        successMessage: "Shopping list started.", failureMessage: (c) => errMsg(c, "Could not save this list.") })}>
      {busy ? "Starting list…" : "Start an empty list"}
    </Button>}
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
  </>;
}
