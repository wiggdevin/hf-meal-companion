/**
 * Four-week endurance plan builder, long-session move, easier toggle, and per-sport/per-account
 * device persistence (Runna row of docs/plans/2026-12-13-craft-spine.md). Pure calendar logic plus
 * account-scoped localStorage only: no coaching prescriptions, and no automatic changes from
 * activity, nutrition targets, or other calendars.
 */
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";

export type Sport = "run" | "ride";
export type EnduranceSession = {
  id: string;
  date: string;
  kind: "easy" | "steady" | "long";
  easier: boolean;
};
export type EndurancePlan = {
  start: string;
  sport: Sport;
  paceSecondsPerKm: number | null;
  sessions: EnduranceSession[];
};

const WEEKS = 4;
const DAYS = WEEKS * 7;
const MIN_PACE_SEC = 1;
const MAX_PACE_SEC = 3599;
const MAX_ID_LENGTH = 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const WEEK_TEMPLATE: readonly { kind: EnduranceSession["kind"]; offset: number }[] = [
  { kind: "easy", offset: 0 },
  { kind: "steady", offset: 2 },
  { kind: "long", offset: 5 },
];

const storageKey = (sport: Sport): string => `endurance-plan:${sport}`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSport = (value: unknown): value is Sport => value === "run" || value === "ride";

const isKind = (value: unknown): value is EnduranceSession["kind"] =>
  value === "easy" || value === "steady" || value === "long";

function isCalendarDate(value: unknown): value is string {
  return typeof value === "string" && DATE_RE.test(value) && shiftCalendarDay(value, 0) === value;
}

function isValidPace(sport: Sport, value: unknown): value is number | null {
  if (value === null) return true;
  if (sport === "ride") return false;
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_PACE_SEC &&
    value <= MAX_PACE_SEC
  );
}

function buildDayOffsets(start: string): Map<string, number> {
  const offsets = new Map<string, number>();
  for (let day = 0; day < DAYS; day += 1) {
    offsets.set(shiftCalendarDay(start, day), day);
  }
  return offsets;
}

function parsePlan(value: unknown): EndurancePlan | null {
  if (!isObject(value) || !isCalendarDate(value.start) || !isSport(value.sport)) return null;
  if (!isValidPace(value.sport, value.paceSecondsPerKm)) return null;
  if (!Array.isArray(value.sessions) || value.sessions.length !== WEEKS * WEEK_TEMPLATE.length) {
    return null;
  }

  const dayOffsets = buildDayOffsets(value.start);
  const seenIds = new Set<string>();
  const seenDates = new Set<string>();
  const weekKinds = Array.from({ length: WEEKS }, () => new Set<EnduranceSession["kind"]>());
  const sessions: EnduranceSession[] = [];

  for (const raw of value.sessions) {
    if (!isObject(raw) || typeof raw.id !== "string" || !isKind(raw.kind) || typeof raw.easier !== "boolean") {
      return null;
    }
    const id = raw.id.trim();
    if (id === "" || id !== raw.id || id.length > MAX_ID_LENGTH || seenIds.has(id)) return null;
    if (typeof raw.date !== "string") return null;
    const offset = dayOffsets.get(raw.date);
    if (offset === undefined || seenDates.has(raw.date)) return null;
    if (raw.kind === "easy" && raw.easier) return null;

    const week = Math.floor(offset / 7);
    const dayInWeek = offset % 7;
    if (raw.kind === "easy" && dayInWeek !== 0) return null;
    if (raw.kind === "steady" && dayInWeek !== 2) return null;
    if (weekKinds[week].has(raw.kind)) return null;

    seenIds.add(id);
    seenDates.add(raw.date);
    weekKinds[week].add(raw.kind);
    sessions.push({ id, date: raw.date, kind: raw.kind, easier: raw.easier });
  }

  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return {
    start: value.start,
    sport: value.sport,
    paceSecondsPerKm: value.paceSecondsPerKm,
    sessions,
  };
}

/** Build a 4-week endurance plan (easy +0, steady +2, long +5 per week). Pure; writes nothing. */
export function makeEndurancePlan(
  start: string,
  sport: Sport,
  paceSecondsPerKm: number | null,
): EndurancePlan {
  if (!isCalendarDate(start)) throw new RangeError(`Invalid start date: ${String(start)}`);
  if (!isSport(sport)) throw new RangeError(`Unsupported sport: ${String(sport)}`);
  const pace = sport === "ride" ? null : paceSecondsPerKm;
  if (!isValidPace(sport, pace)) {
    throw new RangeError(`Invalid run pace: ${String(paceSecondsPerKm)}`);
  }

  const sessions: EnduranceSession[] = [];
  for (let week = 0; week < WEEKS; week += 1) {
    for (const { kind, offset } of WEEK_TEMPLATE) {
      sessions.push({
        id: `${sport}-w${week + 1}-${kind}`,
        date: shiftCalendarDay(start, week * 7 + offset),
        kind,
        easier: false,
      });
    }
  }

  return { start, sport, paceSecondsPerKm: pace, sessions };
}

/**
 * Immutably move a long session to any free date in its own 7-day block.
 * Returns null when the plan, session id, target kind, or target date is invalid or collides.
 */
export function moveLongRun(
  plan: EndurancePlan,
  id: string,
  date: string,
): EndurancePlan | null {
  const clean = parsePlan(plan);
  if (!clean || !isCalendarDate(date)) return null;

  const targetIndex = clean.sessions.findIndex((session) => session.id === id);
  if (targetIndex === -1) return null;
  const target = clean.sessions[targetIndex];
  if (target.kind !== "long") return null;

  const dayOffsets = buildDayOffsets(clean.start);
  const currentOffset = dayOffsets.get(target.date);
  const nextOffset = dayOffsets.get(date);
  if (currentOffset === undefined || nextOffset === undefined) return null;
  if (Math.floor(nextOffset / 7) !== Math.floor(currentOffset / 7)) return null;
  if (clean.sessions.some((session) => session.id !== id && session.date === date)) return null;

  const sessions = clean.sessions.map((session, index) =>
    index === targetIndex ? { ...session, date } : { ...session },
  );
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return { ...clean, sessions };
}

/** Immutably toggle `easier` on a selected `steady` or `long` session; leaves `easy` and pace untouched. */
export function toggleEasier(plan: EndurancePlan, id: string): EndurancePlan {
  return {
    start: plan.start,
    sport: plan.sport,
    paceSecondsPerKm: plan.paceSecondsPerKm,
    sessions: plan.sessions.map((session) =>
      session.id === id && (session.kind === "steady" || session.kind === "long")
        ? { ...session, easier: !session.easier }
        : { ...session },
    ),
  };
}

/** Read and validate the account's saved plan for `sport`, or null when absent, invalid, stale, or blocked. */
export function readEndurancePlan(h: AccountHandle, sport: Sport): EndurancePlan | null {
  if (!h || !isSport(sport) || !isCurrent(h) || isAccountClosing()) return null;
  try {
    const raw = readAccountItem(h, storageKey(sport));
    if (!raw) return null;
    const parsed = parsePlan(JSON.parse(raw));
    return parsed && parsed.sport === sport ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Validate and persist `plan` for account `h` under its sport key.
 * Returns false without writing when `h` is stale or closing, `plan` is invalid, or storage is blocked.
 */
export function saveEndurancePlan(h: AccountHandle, plan: EndurancePlan): boolean {
  if (!h || !isCurrent(h) || isAccountClosing()) return false;
  const clean = parsePlan(plan);
  if (!clean) return false;
  try {
    return writeAccountItem(h, storageKey(clean.sport), JSON.stringify(clean));
  } catch {
    return false;
  }
}
