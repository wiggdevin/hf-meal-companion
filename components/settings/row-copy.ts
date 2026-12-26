import { syncErrorCopy, type SyncStatusState } from "@/components/SyncStatus";
import { HELD_LINE } from "@/lib/device/legacy-adoption";
import { appleHealthConnectionState, type DailyFetch } from "@/lib/health-client";
import { kgToLb } from "@/lib/health/units";
import { mealCountFor, resolveSlotTimes } from "@/lib/plan";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { todayIso } from "@/lib/settings/date";
import { formatHeight } from "@/lib/units/height";
import type { Macros, Settings } from "@/lib/types";
import type { TargetsStatus } from "./use-settings-controller";

/** What each closed row of Settings says is set now. */
const kcal = (n: number) => `${n.toLocaleString("en-US")} kcal`;
export function targetsLine(status: TargetsStatus, training: Macros | null, rest: Macros | null): string {
  if (training && rest) return training.kcal === rest.kcal ? `${kcal(rest.kcal)} a day` : `${kcal(training.kcal)} training, ${kcal(rest.kcal)} rest`;
  return status === "loading" ? "Loading your targets…" : status === "failed" ? "Couldn’t load your targets" : "Finish your profile to get your targets";
}

export function mealsLine(settings: Settings): string {
  const today = todayIso(), [first] = resolveSlotTimes("rest", settings, today);
  return `${mealCountFor(settings, today)} meals a day${first ? `, first at ${clock12(first.time)}` : ""}`;
}

export function connectionsLine(daily: DailyFetch | null, now = new Date()): string {
  if (daily === null) return "Checking…";
  if (daily.disabled) return "Other AI apps";
  if (daily.response === null) return "Couldn’t check your connections";
  const { sources } = daily.response, apple = appleHealthConnectionState(sources, false, now);
  if (apple.status.startsWith("Needs attention")) return "Apple Health needs attention";
  const waiting = apple.status.startsWith("Setup started");
  const linked = [apple.hasActiveSource && !waiting && "Apple Health", sources.some((s) => !s.revoked && s.kind === "oura") && "Oura"].filter(Boolean);
  if (waiting) return `${linked.length > 0 ? "Oura linked, " : ""}Apple Health setup not finished`;
  return linked.length > 0 ? `${linked.join(" and ")} linked` : "Apple Health and Oura are not linked";
}

export function accountLine(state: SyncStatusState): string {
  if (!state.loaded) return "Checking…";
  if (state.email === null) return "Signed out";
  if (state.error !== null) return syncErrorCopy(state.error);
  if (state.pending > 0) return `${state.pending} change${state.pending === 1 ? "" : "s"} waiting to send`;
  return state.held ? HELD_LINE(state.held) : state.email;
}

const SEX: Partial<Record<string, string>> = { female: "Female", male: "Male" };
const one = (n: number) => Math.round(n * 10) / 10;
/** The details the targets are worked out from, in one line, with the weight of the last weigh-in that counted. What is not known is left out. */
export function detailsLine({ sex, birthYear, heightCm, heightUnit, weightUnit, bodyFatPct, ...settings }: Settings): string {
  const weightKg = settings.activeTargetProfile?.inputs?.weightKg ?? settings.weightKg;
  return [sex && SEX[sex], birthYear && `${new Date().getFullYear() - birthYear} years`,
    heightCm != null && formatHeight(heightCm, heightUnit ?? "ft_in"),
    weightKg != null && (weightUnit === "kg" ? `${one(weightKg)} kg` : `${one(kgToLb(weightKg))} lb`),
    bodyFatPct != null && `${bodyFatPct}% body fat`].filter(Boolean).join(", ") || "Not set yet";
}
