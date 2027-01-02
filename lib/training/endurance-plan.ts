// Four-week endurance plan builder and per-sport/per-account device persistence.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { SCHEDULE_CHANGED } from "@/lib/training/schedule";

export type Sport = "run" | "ride";
export type EnduranceSession = { id: string; date: string; kind: "easy" | "steady" | "long"; easier: boolean };
export type EndurancePlan = { start: string; sport: Sport; paceSecondsPerKm: number | null; sessions: EnduranceSession[] };

/** What a session of the plan is called, and what one that is started or logged for it is saved as. */
export const enduranceName = ({ kind, easier }: Pick<EnduranceSession, "kind" | "easier">, sport: Sport): string =>
  easier ? `Easier ${kind} ${sport}` : `${kind[0].toUpperCase()}${kind.slice(1)} ${sport}`;

export const ENDURANCE_DAYS = 28;
const [WEEKS, MIN_PACE_SEC, MAX_PACE_SEC, MAX_ID_LENGTH] = [4, 1, 3599, 60];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The days that a new plan starts with. */
const WEEK_TEMPLATE: readonly { kind: EnduranceSession["kind"]; offset: number }[] = [
  { kind: "easy", offset: 0 }, { kind: "steady", offset: 2 }, { kind: "long", offset: 5 },
];
const storageKey = (sport: Sport) => `endurance-plan:${sport}`;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSport = (v: unknown): v is Sport => v === "run" || v === "ride";
const isKind = (v: unknown): v is EnduranceSession["kind"] => v === "easy" || v === "steady" || v === "long";
const isCalendarDate = (v: unknown): v is string => typeof v === "string" && DATE_RE.test(v) && shiftCalendarDay(v, 0) === v;
const isValidPace = (sport: Sport, v: unknown): v is number | null =>
  v === null || (sport !== "ride" && typeof v === "number" && Number.isInteger(v) && v >= MIN_PACE_SEC && v <= MAX_PACE_SEC);
const buildDayOffsets = (start: string) => new Map(Array.from({ length: ENDURANCE_DAYS }, (_, day) => [shiftCalendarDay(start, day), day]));

function parsePlan(value: unknown): EndurancePlan | null {
  if (!isObj(value) || !isCalendarDate(value.start) || !isSport(value.sport) || !isValidPace(value.sport, value.paceSecondsPerKm)) return null;
  if (!Array.isArray(value.sessions) || value.sessions.length !== WEEKS * WEEK_TEMPLATE.length) return null;
  const dayOffsets = buildDayOffsets(value.start);
  const seenIds = new Set<string>();
  const seenDates = new Set<string>();
  const sessions: EnduranceSession[] = [];
  for (const raw of value.sessions) {
    if (!isObj(raw) || typeof raw.id !== "string" || !isKind(raw.kind) || typeof raw.easier !== "boolean" || typeof raw.date !== "string") return null;
    const id = raw.id.trim();
    if (!id || id !== raw.id || id.length > MAX_ID_LENGTH || seenIds.has(id) || !dayOffsets.has(raw.date) || seenDates.has(raw.date) || (raw.kind === "easy" && raw.easier)) return null;
    seenIds.add(id); seenDates.add(raw.date);
    sessions.push({ id, date: raw.date, kind: raw.kind, easier: raw.easier });
  }
  // Each of them can stand on any free day of the four weeks: the person can move it.
  if (WEEK_TEMPLATE.some(({ kind }) => sessions.filter((s) => s.kind === kind).length !== WEEKS)) return null;
  return { start: value.start, sport: value.sport, paceSecondsPerKm: value.paceSecondsPerKm, sessions: sessions.sort((a, b) => a.date.localeCompare(b.date)) };
}

export function makeEndurancePlan(start: string, sport: Sport, paceSecondsPerKm: number | null): EndurancePlan {
  if (!isCalendarDate(start)) throw new RangeError(`Invalid start date: ${String(start)}`);
  if (!isSport(sport)) throw new RangeError(`Unsupported sport: ${String(sport)}`);
  const pace = sport === "ride" ? null : paceSecondsPerKm;
  if (!isValidPace(sport, pace)) throw new RangeError(`Invalid run pace: ${String(paceSecondsPerKm)}`);
  const sessions = Array.from({ length: WEEKS }, (_, week) =>
    WEEK_TEMPLATE.map(({ kind, offset }) => ({ id: `${sport}-w${week + 1}-${kind}`, date: shiftCalendarDay(start, week * 7 + offset), kind, easier: false })),
  ).flat();
  return { start, sport, paceSecondsPerKm: pace, sessions };
}

export function moveLongRun(plan: EndurancePlan, id: string, date: string): EndurancePlan | null {
  const clean = parsePlan(plan);
  if (!clean || !isCalendarDate(date)) return null;
  const idx = clean.sessions.findIndex((s) => s.id === id);
  if (idx === -1 || clean.sessions[idx].kind !== "long") return null;
  const offsets = buildDayOffsets(clean.start);
  const [curOff, nextOff] = [offsets.get(clean.sessions[idx].date), offsets.get(date)];
  if (curOff === undefined || nextOff === undefined || Math.floor(nextOff / 7) !== Math.floor(curOff / 7)) return null;
  if (clean.sessions.some((s) => s.id !== id && s.date === date)) return null;
  const sessions = clean.sessions.map((s, i) => (i === idx ? { ...s, date } : { ...s })).sort((a, b) => a.date.localeCompare(b.date));
  return { ...clean, sessions };
}

export const toggleEasier = (plan: EndurancePlan, id: string): EndurancePlan => ({
  start: plan.start, sport: plan.sport, paceSecondsPerKm: plan.paceSecondsPerKm,
  sessions: plan.sessions.map((s) => (s.id === id && s.kind !== "easy" ? { ...s, easier: !s.easier } : { ...s })),
});

export function readEndurancePlan(h: AccountHandle, sport: Sport): EndurancePlan | null {
  if (!h || !isSport(sport) || !isCurrent(h) || isAccountClosing()) return null;
  try {
    const raw = readAccountItem(h, storageKey(sport));
    const parsed = raw ? parsePlan(JSON.parse(raw)) : null;
    return parsed?.sport === sport ? parsed : null;
  } catch { return null; }
}

export function saveEndurancePlan(h: AccountHandle, plan: EndurancePlan): boolean {
  if (!h || !isCurrent(h) || isAccountClosing()) return false;
  const clean = parsePlan(plan);
  try {
    const kept = clean ? writeAccountItem(h, storageKey(clean.sport), JSON.stringify(clean)) : false;
    if (kept) window.dispatchEvent(new Event(SCHEDULE_CHANGED)); // The calendar on Train shows these days too.
    return kept;
  } catch { return false; }
}
export function dropEndurancePlan(h: AccountHandle, sport: Sport): boolean {
  if (!isCurrent(h) || isAccountClosing()) return false;
  removeAccountItem(h, storageKey(sport)); window.dispatchEvent(new Event(SCHEDULE_CHANGED));
  return readAccountItem(h, storageKey(sport)) === null;
}
export function clearEndurancePlan(h: AccountHandle, sport: Sport): boolean {
  if (!h || !isCurrent(h) || isAccountClosing()) return false;
  removeAccountItem(h, storageKey(sport));
  if (readAccountItem(h, storageKey(sport)) !== null) return false;
  window.dispatchEvent(new Event(SCHEDULE_CHANGED));
  return true;
}
/** Both plans as they are stored, so a change of either can be watched like the schedule. */
export const storedEndurance = (h: AccountHandle): string => JSON.stringify([readEndurancePlan(h, "run"), readEndurancePlan(h, "ride")].filter(Boolean));
