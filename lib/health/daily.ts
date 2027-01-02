// Pure daily health merge rules matching the §3.5 contract (shared by dashboard, MCP, and roll-up).
import { calendarDateRange } from "@/lib/dates/range";
import type { DailyHealthRow, DailySleep, NormalizedSample } from "@/lib/health/contract";
import { unionNonOverlappingDetail, type Interval } from "@/lib/health/intervals";
import { LB_PER_KG, lbToKg, toCanonical } from "@/lib/health/units";

const LOCAL_DATE_FORMATS = new Map<string, Intl.DateTimeFormat>();
const HEALTHKIT_KIND = "apple_healthkit";
const SLEEP_SESSION_GAP_MS = 3 * 60 * 60 * 1000;
type BodyMassSource = "ingest" | "manual" | null;

function localDateFormat(tz: string): Intl.DateTimeFormat {
  let format = LOCAL_DATE_FORMATS.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    LOCAL_DATE_FORMATS.set(tz, format);
  }
  return format;
}

export function localDateOf(iso: string, tz: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`not an ISO 8601 timestamp: ${iso}`);
  return localDateFormat(tz).format(new Date(ms));
}

export const emptyDay = (localDate: string): DailyHealthRow => ({
  local_date: localDate, steps: null, active_kcal: null, sleep_minutes: null, body_mass_kg: null,
  resting_heart_rate: null, hrv_sdnn: null, readiness_score: null, sources: [], provenance: {},
});

const isWatch = (deviceLabel?: string) => typeof deviceLabel === "string" && /watch/i.test(deviceLabel);
const isOura = (deviceLabel?: string) => typeof deviceLabel === "string" && /oura/i.test(deviceLabel);
export const isHealthKit = (s: NormalizedSample) => s.source_kind === HEALTHKIT_KIND;
export const origin = (deviceLabel?: string): string => deviceLabel ?? "unknown";
const sourceOf = (s: NormalizedSample) => ({ kind: s.source_kind ?? origin(s.device_label), end: s.end_time });
const intervalsFor = (samples: NormalizedSample[]): Interval[] =>
  samples.map((s) => ({ start: Date.parse(s.start_time), end: Date.parse(s.end_time), value: s.value, preferred: isWatch(s.device_label) }));

const pickWinner = (samples: NormalizedSample[], beats: (a: NormalizedSample, b: NormalizedSample) => boolean) =>
  samples.reduce((best, s) => (beats(s, best) ? s : best));
const newerEnd = (a: NormalizedSample, b: NormalizedSample) => Date.parse(a.end_time) > Date.parse(b.end_time);
const latestByEnd = (samples: NormalizedSample[]) => pickWinner(samples, newerEnd);
const maxValueWinner = (samples: NormalizedSample[]) => pickWinner(samples, (a, b) => a.value > b.value || (a.value === b.value && newerEnd(a, b)));
const minValueWinner = (samples: NormalizedSample[]) => pickWinner(samples, (a, b) => a.value < b.value || (a.value === b.value && newerEnd(a, b)));

function unionAttribution(samples: NormalizedSample[]): { value: number; source: { kind: string; end: string } } {
  const union = unionNonOverlappingDetail(intervalsFor(samples));
  const contributors = samples.filter((_, i) => union.contributing[i]);
  return { value: union.total, source: sourceOf(latestByEnd(contributors.length > 0 ? contributors : samples)) };
}

/** The iPhone app's hourly totals (`hourly:<type>:<epoch>`), which Apple Health has already de-duplicated
 *  across devices. A raw reading an older app build uploaded inside such an hour is left out; one in an hour
 *  with no total still counts. A zero total says the hour was emptied in Apple Health: it hides the raw
 *  readings and then goes too, so an empty day stays empty. Reconnecting a phone adds a source, so two sources
 *  can hold the same hour; the largest counts, once. Providers stay apart: the day picks one of them later. Run it before rows are grouped by day: in a zone
 *  with a half-hour offset, a total and the readings it replaces can fall on different days. */
export const HOURLY_TOTAL_PREFIX = "hourly:";
const HOUR_MS = 3_600_000;
type Timed = { type?: string; value: number | string; start_time: string; end_time: string; vendor_sample_id?: string | null };
export const isHourlyTotal = (s: Timed) => s.vendor_sample_id?.startsWith(HOURLY_TOTAL_PREFIX) === true;
export function reconcileHourlyTotals<T extends Timed>(rows: T[], providerOf: (row: T) => string | undefined): T[] {
  const totals = new Map<string, { row: T; until: number }>(); // provider, type and hour → the total, and where it ends (the running hour ends early)
  for (const s of rows) {
    if (!isHourlyTotal(s)) continue;
    const key = `${providerOf(s)}:${s.type}:${Math.floor(Date.parse(s.start_time) / HOUR_MS)}`;
    const [held, end] = [totals.get(key), Date.parse(s.end_time)];
    const more = held ? Number(s.value) - Number(held.row.value) || end - Date.parse(held.row.end_time) : 1;
    totals.set(key, { row: held && more <= 0 ? held.row : s, until: Math.max(held?.until ?? end, end) });
  }
  if (totals.size === 0) return rows;
  const kept = new Set([...totals.values()].map((t) => t.row));
  return rows.filter((s) => {
    if (isHourlyTotal(s)) return Number(s.value) > 0 && kept.has(s);
    if (providerOf(s) !== HEALTHKIT_KIND) return true;
    const [start, end] = [Date.parse(s.start_time), Date.parse(s.end_time)];
    for (let hour = Math.floor(start / HOUR_MS); hour * HOUR_MS < Math.max(end, start + 1); hour += 1) {
      const until = totals.get(`${HEALTHKIT_KIND}:${s.type}:${hour}`)?.until;
      if (until !== undefined && start < until) return false;
    }
    return true;
  });
}

/** One provider per day: pick largest total; tie-break apple_healthkit > Apple export/legacy > Oura > Apple rows with Oura in the
 *  label. Those stay apart from other Apple rows and from Oura's own total, because each can already hold the ring's whole day. */
function activityAttribution(samples: NormalizedSample[]) {
  const providerOf = (s: NormalizedSample) =>
    s.source_kind === "oura" ? 2 : (isHealthKit(s) ? 0 : 1) + (isOura(s.device_label) ? 3 : 0);
  const totals = [0, 1, 2, 3, 4].map((p) => samples.filter((s) => providerOf(s) === p)).filter((b) => b.length > 0).map(unionAttribution);
  return totals.reduce((best, t) => (t.value > best.value ? t : best));
}

function heartAndReadiness(ordered: NormalizedSample[]): { values: Partial<DailyHealthRow>; provenance: DailyHealthRow["provenance"] } {
  const values: Partial<DailyHealthRow> = {};
  const provenance: DailyHealthRow["provenance"] = {};
  const rhr = ordered.filter((s) => s.type === "resting_heart_rate");
  if (rhr.length > 0) { const w = minValueWinner(rhr); values.resting_heart_rate = w.value; provenance.resting_heart_rate = sourceOf(w); }
  const hrv = ordered.filter((s) => s.type === "hrv_sdnn");
  // The historic column holds both Oura's nightly HRV and Apple's SDNN.
  // Prefer direct ring observations. Never average two source kinds together.
  if (hrv.length > 0) {
    const provider = hrv.some((s) => s.source_kind === "oura") ? "oura" : sourceOf(latestByEnd(hrv)).kind;
    const same = hrv.filter((s) => sourceOf(s).kind === provider);
    values.hrv_sdnn = same.reduce((sum, s) => sum + s.value, 0) / same.length;
    provenance.hrv_sdnn = sourceOf(latestByEnd(same));
  }
  const readiness = ordered.filter((s) => s.type === "readiness_score");
  if (readiness.length > 0) { const w = latestByEnd(readiness); values.readiness_score = w.value; provenance.readiness_score = sourceOf(w); }
  return { values, provenance };
}

function sleepAttribution(sleep: NormalizedSample[]) {
  const oura = sleep.filter((s) => isOura(s.device_label));
  if (oura.length > 0) { const w = maxValueWinner(oura); return { value: w.value, source: sourceOf(w) }; }
  const [healthKit, legacy] = [sleep.filter(isHealthKit), sleep.filter((s) => !isHealthKit(s))];
  const legacyWinner = legacy.length > 0 ? maxValueWinner(legacy) : null;
  const fromLegacy = legacyWinner ? { value: legacyWinner.value, source: sourceOf(legacyWinner) } : null;
  if (healthKit.length === 0 && fromLegacy) return fromLegacy;
  const fromHealthKit = unionAttribution(healthKit);
  return fromLegacy && fromLegacy.value >= fromHealthKit.value ? fromLegacy : fromHealthKit;
}

/** Assigns each HealthKit sleep stage to the local date its sleep session began (gap <= 3 h). */
export function healthKitSleepDates(samples: NormalizedSample[]): Map<NormalizedSample, string> {
  const dates = new Map<NormalizedSample, string>();
  const stages = samples.filter((s) => s.type === "sleep_asleep" && isHealthKit(s)).sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  let [sessionDate, sessionEnd] = ["", Number.NEGATIVE_INFINITY];
  for (const stage of stages) {
    if (Date.parse(stage.start_time) - sessionEnd > SLEEP_SESSION_GAP_MS) sessionDate = localDateOf(stage.start_time, stage.tz);
    sessionEnd = Math.max(sessionEnd, Date.parse(stage.end_time));
    dates.set(stage, sessionDate);
  }
  return dates;
}

/** Every sleep recorded as begun on one date, each with its own minutes, start and end: a night begun after midnight, a nap and the next night can
 * share it. HealthKit sends stages, which join into one sleep across gaps of up to 3 h; any other provider's record is already a whole sleep.
 * Records of the same hours all stay: which one speaks is decided once, for the morning it ended, in lib/health/night.ts. */
function sleepsOf(ordered: NormalizedSample[], day: NormalizedSample[]): DailySleep[] {
  const sessions: NormalizedSample[][] = []; const stages = ordered.filter(isHealthKit);
  // A ring that writes to Apple Health keeps its own sleep: joined to the watch's, a shorter record would disappear.
  for (const device of [stages.filter((s) => isOura(s.device_label)), stages.filter((s) => !isOura(s.device_label))]) {
    let until = Number.NEGATIVE_INFINITY;
    for (const s of device) {
      if (Date.parse(s.start_time) - until > SLEEP_SESSION_GAP_MS) sessions.push([]);
      sessions.at(-1)!.push(s); until = Math.max(until, Date.parse(s.end_time));
    }
  }
  return [...sessions, ...ordered.filter((s) => !isHealthKit(s)).map((s) => [s])].map((samples) => {
    const { value, source } = unionAttribution(samples);
    const sleep: DailySleep = { minutes: Math.round(value), start: samples[0].start_time, end: latestByEnd(samples).end_time,
      kind: isOura(samples[0].device_label) ? "oura" : source.kind };
    // Sleep, HRV, lowest pulse and in-bed duration are siblings of one Oura document.
    // A nap and the next night can have the same start date. Do not attach the day's mean.
    if (samples[0].source_kind === "oura") {
      const match = (type: NormalizedSample["type"]) => day.find((s) => s.type === type && s.source_kind === "oura"
        && s.start_time === sleep.start && s.end_time === sleep.end)?.value ?? null;
      sleep.ring = { hrv: match("hrv_sdnn"), rhr: match("resting_heart_rate"), inBed: match("sleep_in_bed") };
    }
    return sleep;
  }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

export function rollUpDay(samples: NormalizedSample[], tz: string): DailyHealthRow {
  if (samples.length === 0) throw new Error("rollUpDay needs at least one sample");
  const ordered = [...samples].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  const row = emptyDay(localDateOf(ordered[0].start_time, ordered[0].tz || tz));

  const steps = ordered.filter((s) => s.type === "step_count");
  if (steps.length > 0) { const r = activityAttribution(steps); row.steps = Math.round(r.value); row.provenance.step_count = r.source; }
  const energy = ordered.filter((s) => s.type === "active_energy");
  if (energy.length > 0) { const r = activityAttribution(energy); row.active_kcal = Math.round(r.value); row.provenance.active_energy = r.source; }
  const sleep = ordered.filter((s) => s.type === "sleep_asleep");
  if (sleep.length > 0) { const r = sleepAttribution(sleep); row.sleep_minutes = Math.round(r.value); row.provenance.sleep_asleep = r.source; row.sleeps = sleepsOf(sleep, ordered); }
  const weighIns = ordered.filter((s) => s.type === "body_mass");
  if (weighIns.length > 0) {
    const ingest = weighIns.filter((s) => s.source_kind !== "manual"); // scale beats manual entry
    const latest = (ingest.length > 0 ? ingest : weighIns).at(-1)!;
    row.body_mass_kg = Math.round(toCanonical("body_mass", latest.value, latest.unit).value * 1000) / 1000;
    row.provenance.body_mass = sourceOf(latest);
  }
  const heart = heartAndReadiness(ordered);
  Object.assign(row, heart.values);
  Object.assign(row.provenance, heart.provenance);
  row.sources = [...new Set(ordered.map((s) => origin(s.device_label)))].sort();
  return row;
}

export function bodyMassSource(day: DailyHealthRow | undefined): BodyMassSource {
  const kind = day?.provenance?.body_mass?.kind;
  if (day?.body_mass_kg == null || !kind) return null;
  return kind === "manual" ? "manual" : "ingest";
}

/** Precedence: ingest scale > local typed value > synced manual copy > null. */
export function pillWeightLb(bodyMassKg: number | null | undefined, source: BodyMassSource | undefined, localLb: number | undefined): number | null {
  const kg = typeof bodyMassKg === "number" ? bodyMassKg : null;
  const lb = kg !== null && source !== "manual" ? kg * LB_PER_KG : typeof localLb === "number" ? localLb : kg !== null ? kg * LB_PER_KG : null;
  return lb === null ? null : Math.round(lb * 10) / 10;
}

/** The days with the weigh-ins this phone holds, by the same precedence. A stored copy can end before today: a newer weigh-in moves it on. */
export function withPhoneWeights(days: DailyHealthRow[], held: Record<string, { date: string; weightLb?: number }>, today: string): DailyHealthRow[] {
  const last = days.at(-1)?.local_date ?? today;
  const newer = Object.values(held).some((d) => d.date > last && d.date <= today && typeof d.weightLb === "number");
  const range = newer ? calendarDateRange(last, today, undefined, Infinity) : null;
  return [...days, ...(range?.ok ? range.dates.slice(1).map(emptyDay) : [])].map((row) => {
    const lb = held[row.local_date]?.weightLb;
    return typeof lb !== "number" || (row.body_mass_kg !== null && bodyMassSource(row) !== "manual") ? row : { ...row, body_mass_kg: lbToKg(lb) };
  });
}
