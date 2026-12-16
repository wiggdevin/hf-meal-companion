"use client";

import Button from "@/components/ui/Button";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { defaultShoppingDraft, type ShoppingDraft } from "@/components/ShoppingControls";
import type { ShoppingSnapshot } from "@/lib/shopping-client";
import { ruleMarkKey } from "@/lib/rule-mark";
import { normalizeMealPeople } from "@/lib/shopping/diners";
import type { PantryItem, ShoppingPeriod } from "@/lib/shopping/types";
import { loadStore } from "@/lib/store";
import { cookingEffortFromDietPrefs } from "@/lib/sync/user-settings";
import type { RuleMark as RuleMarkValue } from "@/lib/types";

export function dateInZone(timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (key: string) => parts.find((part) => part.type === key)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function initialDraft(): ShoppingDraft {
  const settings = loadStore().settings;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const draft = defaultShoppingDraft(dateInZone(timezone), timezone);
  const effort = cookingEffortFromDietPrefs(settings.dietPrefs);
  return { ...draft, effort: effort === "none" || effort === "minimal" ? effort : "standard" };
}

export function draftFromPeriod(period: ShoppingPeriod): ShoppingDraft {
  const mealPeople = normalizeMealPeople(period.mealPeople);
  return {
    startDate: period.startDate,
    endDate: period.endDate,
    timezone: period.timezone,
    people: period.people,
    ...(mealPeople ? { mealPeople } : {}),
    mealCoverage: period.mealCoverage,
    mode: period.mode,
    ...(period.priceMode ? { priceMode: period.priceMode } : {}),
    effort: period.effort,
    maxActiveMinutes: period.maxActiveMinutes,
    variety: period.variety,
    budgetAmount: period.budgetAmount,
    currency: period.currency,
    locale: period.locale,
    lockMode: period.lockMode,
    title: period.title ?? null,
  };
}

export function snapshotFingerprint(next: ShoppingSnapshot, stock: PantryItem[]): string {
  // Marks are judged on every read, not stored, so a rule change moves them with no new revision:
  // they are part of the fingerprint, or an open preview would keep showing the old marks.
  const versions = (rows: { id: string; revision: number; ruleMark?: RuleMarkValue | null }[]) =>
    rows.map((row) => `${row.id}:${row.revision}:${ruleMarkKey(row.ruleMark)}`).sort();
  return JSON.stringify([
    next.period?.id,
    next.period?.revision,
    next.period?.planRevision,
    versions(next.lines),
    versions(next.purchaseWindows ?? []),
    versions(stock),
  ]);
}

export function BlankListFeedback({
  enabled,
  disabled,
  problem,
  busy,
  onSave,
}: {
  enabled: boolean;
  disabled: boolean;
  busy: boolean;
  onSave: () => Promise<void>;
  /** Why the list cannot start yet, said beside the button rather than leaving it grey. */
  problem?: string | null;
}) {
  const feedback = useActionFeedback();
  return (
    <>
      {enabled && problem && <p className="m-0 text-tiny text-muted">{problem} Fix it in the Plan tab.</p>}
      {enabled && (
        <Button
          disabled={disabled || feedback.controlProps.disabled}
          className={feedback.controlProps.className}
          data-feedback-state={feedback.controlProps["data-feedback-state"]}
          aria-busy={feedback.controlProps["aria-busy"]}
          onClick={() => {
            void feedback.run(onSave, {
              kind: "commit",
              confirm: "notice",
              successMessage: "Shopping list started.",
              failureMessage: (cause) => (cause instanceof Error ? cause.message : "Could not save this list."),
            });
          }}
        >
          {busy ? "Starting list…" : "Start an empty list"}
        </Button>
      )}
      <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    </>
  );
}
