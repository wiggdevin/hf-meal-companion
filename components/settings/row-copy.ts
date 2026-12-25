import { syncErrorCopy, type SyncStatusState } from "@/components/SyncStatus";
import { appleHealthConnectionState, type DailyFetch } from "@/lib/health-client";
import { kgToLb } from "@/lib/health/units";
import { mealCountFor } from "@/lib/plan";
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
  const shift = settings.shiftMinutes;
  return `${mealCountFor(settings, todayIso())} meals a day, ${shift === 0 ? "on schedule" : `${Math.abs(shift)} minutes ${shift < 0 ? "earlier" : "later"}`}`;
}

export function connectionsLine(daily: DailyFetch | null, now = new Date()): string {
  const sources = daily?.response?.sources ?? [], apple = appleHealthConnectionState(sources, false, now);
  if (apple.status.startsWith("Needs attention")) return "Apple Health needs attention";
  const waiting = apple.status.startsWith("Setup started");
  const linked = [apple.hasActiveSource && !waiting && "Apple Health", sources.some((s) => !s.revoked && s.kind === "oura") && "Oura"].filter(Boolean);
  if (waiting) return `${linked.length > 0 ? "Oura linked, " : ""}Apple Health setup not finished`;
  return linked.length > 0 ? `${linked.join(" and ")} linked` : "Apple Health, Oura and other AI apps";
}

export function accountLine(state: SyncStatusState): string {
  if (!state.loaded) return "Checking…";
  if (state.email === null) return "Signed out";
  if (state.error !== null) return syncErrorCopy(state.error);
  return state.pending > 0 ? `${state.pending} change${state.pending === 1 ? "" : "s"} waiting to send` : state.email;
}

const SEX: Partial<Record<string, string>> = { female: "Female", male: "Male" };
const one = (n: number) => Math.round(n * 10) / 10;
/** The details the targets are worked out from, in one line. What is not known is left out. */
export function detailsLine({ sex, birthYear, heightCm, heightUnit, weightKg, weightUnit, bodyFatPct }: Settings): string {
  return [sex && SEX[sex], birthYear && `${new Date().getFullYear() - birthYear} years`,
    heightCm != null && formatHeight(heightCm, heightUnit ?? "ft_in"),
    weightKg != null && (weightUnit === "kg" ? `${one(weightKg)} kg` : `${one(kgToLb(weightKg))} lb`),
    bodyFatPct != null && `${bodyFatPct}% body fat`].filter(Boolean).join(", ") || "Not set yet";
}
