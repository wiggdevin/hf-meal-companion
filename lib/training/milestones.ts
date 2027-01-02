/** Privacy-first proactive coaching milestones with private preview, deliberate publishing,
 * dismissal, frequency controls, and quiet hours. Never auto-shares health, weight, or lab details. */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { localIsoDate } from "@/lib/settings/date";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { TrainingSummary } from "@/lib/training/schema";
import { isRefusedSession } from "@/lib/training/shared";

export type MilestoneFrequency = "all" | "weekly" | "off";

export type MilestonePrefs = {
  frequency: MilestoneFrequency;
  quietStartHour: number;
  quietEndHour: number;
  dismissedIds: string[];
  lastShownDate: string | null;
};

export type WorkoutMilestone = {
  id: string;
  title: string;
  summary: string;
  /** Safe share preview — strictly workout consistency only; never includes body weight, calories, HRV, sleep, or medical notes. */
  shareDraft: string;
};

const KEY = "coaching:milestone-prefs";
const MAX_DISMISSED = 24;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Reachable thresholds within the app's 40-session recent history window. */
const COUNT_MILESTONES = new Set<number>([1, 5, 10, 20, 30, 40]);

export const DEFAULT_MILESTONE_PREFS: MilestonePrefs = {
  frequency: "weekly",
  quietStartHour: 21,
  quietEndHour: 7,
  dismissedIds: [],
  lastShownDate: null,
};

const clampHour = (h: unknown, fallback: number): number =>
  typeof h === "number" && Number.isInteger(h) && h >= 0 && h <= 23 ? h : fallback;

export function readMilestonePrefs(h: AccountHandle | null): MilestonePrefs {
  if (!h || !isCurrent(h)) return DEFAULT_MILESTONE_PREFS;
  try {
    const raw = readAccountItem(h, KEY);
    if (!raw) return DEFAULT_MILESTONE_PREFS;
    const p = JSON.parse(raw) as Partial<MilestonePrefs>;
    const frequency: MilestoneFrequency =
      p.frequency === "all" || p.frequency === "weekly" || p.frequency === "off"
        ? p.frequency
        : DEFAULT_MILESTONE_PREFS.frequency;
    return {
      frequency,
      quietStartHour: clampHour(p.quietStartHour, DEFAULT_MILESTONE_PREFS.quietStartHour),
      quietEndHour: clampHour(p.quietEndHour, DEFAULT_MILESTONE_PREFS.quietEndHour),
      dismissedIds: Array.isArray(p.dismissedIds)
        ? p.dismissedIds.filter((x): x is string => typeof x === "string" && x.length > 0).slice(-MAX_DISMISSED)
        : [],
      lastShownDate: typeof p.lastShownDate === "string" && ISO_DATE.test(p.lastShownDate) ? p.lastShownDate : null,
    };
  } catch {
    return DEFAULT_MILESTONE_PREFS;
  }
}

export function saveMilestonePrefs(h: AccountHandle, next: MilestonePrefs): MilestonePrefs | null {
  if (!isCurrent(h)) return null;
  const clean: MilestonePrefs = {
    frequency: next.frequency,
    quietStartHour: clampHour(next.quietStartHour, DEFAULT_MILESTONE_PREFS.quietStartHour),
    quietEndHour: clampHour(next.quietEndHour, DEFAULT_MILESTONE_PREFS.quietEndHour),
    dismissedIds: [...new Set(next.dismissedIds)].slice(-MAX_DISMISSED),
    lastShownDate: next.lastShownDate && ISO_DATE.test(next.lastShownDate) ? next.lastShownDate : null,
  };
  return writeAccountItem(h, KEY, JSON.stringify(clean)) ? clean : null;
}

/** Re-reads latest stored prefs before merging a patch so concurrent tab edits are not overwritten. */
export function patchMilestonePrefs(h: AccountHandle, patch: Partial<MilestonePrefs>): MilestonePrefs | null {
  const cur = readMilestonePrefs(h);
  return saveMilestonePrefs(h, {
    ...cur,
    ...patch,
    dismissedIds: patch.dismissedIds ?? cur.dismissedIds,
  });
}

export function dismissMilestone(h: AccountHandle, milestoneId: string): MilestonePrefs | null {
  const cur = readMilestonePrefs(h);
  return saveMilestonePrefs(h, { ...cur, dismissedIds: [...cur.dismissedIds, milestoneId] });
}

export function markMilestoneShown(h: AccountHandle, today: string): MilestonePrefs | null {
  return patchMilestonePrefs(h, { lastShownDate: today });
}

/** True when the given local hour (0..23) falls inside the user's quiet-hours window (supports overnight wrap). */
export function isQuietHours(hour: number, prefs: Pick<MilestonePrefs, "quietStartHour" | "quietEndHour">): boolean {
  const { quietStartHour: start, quietEndHour: end } = prefs;
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

function uniqueFinishedCount(sessions: readonly LocalTrainingSession[], recent: readonly TrainingSummary[]): number {
  const ids = new Set<string>();
  for (const s of sessions) {
    if (s.session.status === "finished" && !isRefusedSession(s)) ids.add(s.session.id);
  }
  for (const r of recent) if (r.id) ids.add(r.id);
  return ids.size;
}

/** Detects a meaningful workout milestone on exact thresholds while respecting frequency, dismissal, and quiet hours. */
export function detectMilestone(
  sessions: readonly LocalTrainingSession[],
  recent: readonly TrainingSummary[],
  prefs: MilestonePrefs,
  now: Date = new Date(),
): WorkoutMilestone | null {
  if (prefs.frequency === "off") return null;
  if (isQuietHours(now.getHours(), prefs)) return null;
  const today = localIsoDate(now);
  if (prefs.frequency === "weekly" && prefs.lastShownDate) {
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${prefs.lastShownDate}T00:00:00Z`)) / 86_400_000);
    if (days >= 0 && days < 7) return null;
  }
  const total = uniqueFinishedCount(sessions, recent);
  if (!COUNT_MILESTONES.has(total)) return null;
  const id = `workouts:${total}`;
  if (prefs.dismissedIds.includes(id)) return null;
  const title = total === 1 ? "First workout completed" : `${total} workouts completed`;
  const summary = total === 1
    ? "You logged your first session. Consistency starts with showing up."
    : `${total} finished sessions logged. Steady weeks build durable progress.`;
  const shareDraft = total === 1
    ? "Logged my first workout in JADOS."
    : `Hit ${total} workouts completed — staying consistent this block.`;
  return { id, title, summary, shareDraft };
}
