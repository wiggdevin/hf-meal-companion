// Pure, deterministic parser for one-sentence training plan requests (typed or dictated).
// Never diagnoses injuries, never promises safety, and never assigns incompatible loaded plans.
import { defaultWeekdaysForCount, prefillAnswers, WEEKDAY_SHORT, type BuilderAnswers, type BuilderContext,
  type SessionLengthMinutes } from "@/lib/training/program-builder";
import type { ProgramGoal, ProgramLevel } from "@/lib/training/program-library";
import type { ScheduleCount } from "@/lib/training/schedule";
import type { Equipment } from "@/lib/training/strength-program";

export type RequestSafetyLevel = "none" | "hold";
export type RequestSafety = {
  level: RequestSafetyLevel;
  areas: string[];
  blockedLoadedPlan: boolean;
  title: string | null;
  message: string | null;
};
export type TimeOfDayPreference = "morning" | "midday" | "evening";
export type ParsedProgramRequest = {
  raw: string;
  goal?: ProgramGoal;
  level?: ProgramLevel;
  days?: ScheduleCount;
  weekdays?: number[];
  explicitWeekdays?: number[];
  requestedSingleDay?: number;
  avoidWeekdays: number[];
  equipment?: Equipment;
  lengthMinutes?: SessionLengthMinutes;
  timeOfDay?: TimeOfDayPreference;
  flexibleSchedule?: boolean;
  matched: string[];
  notes: string[];
  safety: RequestSafety;
  hasConstraints: boolean;
};
export type AppliedProgramRequest = {
  parsed: ParsedProgramRequest;
  answers: BuilderAnswers;
  defaulted: string[];
  canAutoReview: boolean;
};

const MAX_INPUT = 500;
const WORD_NUMBERS: readonly [RegExp, string][] = [
  [/\bhalf\s+(?:an?\s+)?hour\b/g, "30 min"],
  [/\b(?:an?|one)\s+and\s+(?:a\s+)?half\s+hours?\b/g, "90 min"],
  [/\b(?:an?|one|1)\s+hour\b/g, "60 min"],
  [/\b(?:two|2)\s+hours\b/g, "120 min"],
  [/\bonce\b/g, "1 time"],
  [/\btwice\b/g, "2 times"],
  [/\bthrice\b/g, "3 times"],
  [/\btwenty[\s-]+five\b/g, "25"],
  [/\bthirty[\s-]+five\b/g, "35"],
  [/\bforty[\s-]+five\b/g, "45"],
  [/\bfifteen\b/g, "15"],
  [/\btwenty\b/g, "20"],
  [/\bthirty\b/g, "30"],
  [/\bforty\b/g, "40"],
  [/\bfifty\b/g, "50"],
  [/\bsixty\b/g, "60"],
  [/\bone\b/g, "1"],
  [/\btwo\b/g, "2"],
  [/\bthree\b/g, "3"],
  [/\bfour\b/g, "4"],
  [/\bfive\b/g, "5"],
  [/\bsix\b/g, "6"],
  [/\bseven\b/g, "7"],
];
const DAY_TOKENS: readonly [RegExp, number][] = [
  [/\b(?:monday|mon)\b/g, 0],
  [/\b(?:tuesday|tues|tue)\b/g, 1],
  [/\b(?:wednesday|weds|wed)\b/g, 2],
  [/\b(?:thursday|thurs|thur|thu)\b/g, 3],
  [/\b(?:friday|fri)\b/g, 4],
  [/\b(?:saturday|sat(?!\s+(?:at|down|all|around|still|for|in)))\b/g, 5],
  [/\b(?:sunday|sun(?!\s*(?:shine|light|rise|set|burn)))\b/g, 6],
];
const DAY_WORD = "(?:monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)";
const NEGATED_DAY_LIST = new RegExp(
  `\\b(?:no|not(?:\\s+on)?|skip(?:ping)?|except(?:\\s+on)?|avoid(?:ing)?|busy(?:\\s+on)?|off(?:\\s+on)?|unavailable(?:\\s+on)?|can'?t\\s+(?:do|train|work\\s+out)(?:\\s+on)?|cannot\\s+(?:do|train|work\\s+out)(?:\\s+on)?)\\s+(${DAY_WORD}(?:(?:\\s*,\\s*(?:or|and|nor)\\s+|\\s*(?:,|/|&)\\s*|\\s+(?:or|and|nor)\\s+)${DAY_WORD})*)\\b`,
  "g",
);
const NEGATED_TIME = /\b(?:no|not|never|avoid(?:ing)?|skip(?:ping)?)\s+(?:early\s+)?(?:mornings?|midday|noon|lunchtime|afternoons?|evenings?|nights?)\b/g;
const NEGATED_WEEKENDS = /\b(?:no|not|skip(?:ping)?|except|avoid(?:ing)?|busy(?:\s+on)?|off(?:\s+on)?|can'?t\s+(?:do|train|work\s+out)(?:\s+on)?)\s+weekends?\b|\bweekdays?\s+only\b|\b(?:mon(?:day)?\s*(?:-|to|through)\s*fri(?:day)?)\b/g;
const TIME_OF_DAY_LABEL: Record<TimeOfDayPreference, string> = {
  morning: "Morning",
  midday: "Midday",
  evening: "Evening",
};
const NEGATED_INJURY = /\b(?:no|not|without|zero)\s+(?:any\s+)?(?:current\s+|recent\s+)?(?:(?:knee|back|shoulder|hip|ankle|wrist|elbow|neck|joint)\s+)?(?:injur(?:y|ies|ed)|pain|aches?|soreness|issues?|limitations?|problems?)\b|\b(?:pain|injury)[\s-]?free\b/g;
const RED_FLAG = /\b(?:surger(?:y|ies)|post[\s-]?op|fractur(?:e|ed)|broken\s+(?:bone|arm|leg|wrist|ankle|foot|rib|collarbone|hip)|torn|tear|ruptur(?:e|ed)|herniat(?:ed|ion)|bulging\s+disc|slipped\s+disc|dislocat(?:ed|ion)|concussion|chest\s+pain|dizz(?:y|iness)|faint(?:ing)?|heart\s+(?:condition|problem|issue)|pregnant|pregnancy|postpartum|post[\s-]?natal|sharp\s+pain|severe\s+pain|acute\s+(?:pain|injury)|numb(?:ness)?|tingling|swollen|swelling|rehab(?:bing|ilitation)?|physical\s+therap(?:y|ist)|doctor\s+(?:said|told|advised)|medical\s+condition)\b/;
const INJURY = /\b(?:injur(?:y|ies|ed)|hurt(?:s|ing)?|pain(?:ful)?|ache|aching|strain(?:ed)?|sprain(?:ed)?|tweaked|pulled\s+(?:a\s+|my\s+)?(?:muscle|back|hamstring|calf|groin|quad|shoulder)|tend[io]nitis|tendinopathy|bursitis|arthritis|sciatica|impingement|flare[\s-]?up|inflamed|inflammation|chronic\s+pain|(?:sore|bad|weak)\s+(?:knees?|lower\s+back|upper\s+back|back|shoulders?|hips?|wrists?|ankles?|neck|elbows?|feet|foot|joints?)|(?:knee|back|shoulder|hip|wrist|ankle|neck|elbow|joint)\s+(?:issues?|problems?|trouble|discomfort)|can'?t\s+(?:squat|lunge|jump|run|press|lift|kneel|bend|reach\s+overhead)|avoid\s+(?:jumping|impact|squats?|lunges?|overhead|heavy\s+lifting|running|kneeling)|no\s+(?:jumping|high[\s-]?impact|heavy\s+lifting))\b/;
const SAFETY_AREAS: readonly [RegExp, string][] = [
  [/\b(?:knees?|acl|mcl|meniscus|patella)\b/, "knee"],
  [/\b(?:lower\s+back|upper\s+back|lumbar|spine|spinal|disc|sciatica|neck|cervical)\b|\b(?:bad|sore|hurting|aching|injured)\s+back\b|\bback\s+(?:pain|injury|issue|issues|problem|problems|hurts|aches|strain|discomfort)\b/, "back or spine"],
  [/\b(?:shoulders?|rotator\s+cuff|labrum|collarbone)\b/, "shoulder"],
  [/\b(?:hips?|groin)\b/, "hip"],
  [/\b(?:ankles?|foot|feet|plantar|achilles|shin)\b/, "ankle or foot"],
  [/\b(?:wrists?|elbows?|carpal)\b/, "wrist or elbow"],
  [/\b(?:pregnant|pregnancy|postpartum|post[\s-]?natal)\b/, "pregnancy or postpartum"],
];
const GOAL_LABELS: Record<ProgramGoal, string> = {
  strength: "Get stronger", muscle: "Build muscle", hybrid: "Run + lift", mobility: "Move better", express: "Short on time",
};
const LEVEL_LABELS: Record<ProgramLevel, string> = { new: "New to it", some: "Some experience", regular: "Training regularly" };
const SPREAD_ORDER = [0, 4, 2, 1, 3, 5, 6] as const;

function normalizeText(raw: string): string {
  let out = raw.slice(0, MAX_INPUT).toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  for (const [pattern, replacement] of WORD_NUMBERS) out = out.replace(pattern, replacement);
  return out;
}

const clampCount = (n: number): ScheduleCount => (n <= 2 ? 2 : n >= 4 ? 4 : 3);
const dayIndexOf = (token: string): number => DAY_TOKENS.find(([re]) => { re.lastIndex = 0; return re.test(token); })?.[1] ?? -1;
const formatDays = (days: readonly number[]) => days.map((d) => WEEKDAY_SHORT[d]).join(", ");

function pickWeekdays(count: ScheduleCount, required: readonly number[], avoid: ReadonlySet<number>): { weekdays: number[]; relaxedAvoid: boolean } {
  const picked = [...new Set(required.filter((d) => d >= 0 && d <= 6))].slice(0, count);
  for (const d of defaultWeekdaysForCount(count)) if (picked.length < count && !picked.includes(d) && !avoid.has(d)) picked.push(d);
  for (const d of SPREAD_ORDER) if (picked.length < count && !picked.includes(d) && !avoid.has(d)) picked.push(d);
  let relaxedAvoid = false;
  for (const d of SPREAD_ORDER) {
    if (picked.length < count && !picked.includes(d)) { picked.push(d); relaxedAvoid = true; }
  }
  return { weekdays: picked.sort((a, b) => a - b), relaxedAvoid };
}

function mapMinutes(rawMinutes: number, notes: string[]): SessionLengthMinutes {
  if (rawMinutes <= 30) {
    if (rawMinutes < 25) notes.push(`Shortest program session is 25 min (requested ${rawMinutes} min).`);
    else if (rawMinutes !== 25) notes.push(`Matched ${rawMinutes} min to 25 min sessions to fit your window (switch to 35 min in Adjust answers if you prefer).`);
    return 25;
  }
  if (rawMinutes <= 40) {
    if (rawMinutes !== 35) notes.push(`Matched ${rawMinutes} min to 35 min sessions.`);
    return 35;
  }
  if (rawMinutes > 45) notes.push(`Longest program session is 45 min (requested ${rawMinutes} min).`);
  else if (rawMinutes !== 45) notes.push(`Matched ${rawMinutes} min to 45 min sessions.`);
  return 45;
}

function detectSafety(norm: string): RequestSafety {
  const cleaned = norm.replace(NEGATED_INJURY, " ");
  const hasRedFlag = RED_FLAG.test(cleaned);
  const hasInjury = INJURY.test(cleaned);
  if (!hasRedFlag && !hasInjury) return { level: "none", areas: [], blockedLoadedPlan: false, title: null, message: null };
  const areas = SAFETY_AREAS.filter(([re]) => re.test(cleaned)).map(([, label]) => label);

  return {
    level: "hold", areas, blockedLoadedPlan: true,
    title: "Held back on a loaded plan",
    message: "I can't diagnose this or choose safe movements. Check with a clinician before starting a program.",
  };
}

export function parseProgramRequest(raw: string): ParsedProgramRequest {
  const trimmed = raw.trim();
  const norm = normalizeText(trimmed);
  const matched: string[] = [];
  const notes: string[] = [];

  if (!norm) {
    return { raw: trimmed, avoidWeekdays: [], matched, notes, hasConstraints: false,
      safety: { level: "none", areas: [], blockedLoadedPlan: false, title: null, message: null } };
  }

  // 1. Goal
  const noRun = /\b(?:no|not|without|don'?t\s+(?:want\s+to\s+)?|hate|avoid(?:ing)?|skip)\s+(?:any\s+)?run(?:ning|s)?\b/.test(norm);
  const wantsRun = !noRun && /\b(?:run(?:ning|s)?|jog(?:ging)?|5k|10k|half\s+marathon|marathon|tempo\s+run|cardio)\b/.test(norm);
  const wantsHybrid = /\b(?:hybrid|run\s*(?:\+|and|&)\s*lift|lift\s*(?:\+|and|&)\s*run)\b/.test(norm);
  const wantsMobility = /\b(?:mobilit(?:y|ies)|move\s+better|stretch(?:ing)?|flexibilit(?:y|ies)|recover(?:y|ing)\s+(?:flow|plan|routine)|yoga|unwind|gentle\s+flow)\b/.test(norm);
  const wantsExpress = /\b(?:express|short\s+on\s+time|quick\s+(?:workout|workouts|session|sessions|circuit|circuits)|hiit|timed\s+circuit|circuits?)\b/.test(norm);
  const wantsMuscle = /\b(?:muscle|hypertrophy|upper\s*\/?\s*lower|bodybuild(?:ing)?|lean\s+mass|sculpt|bulk(?:ing)?|ton(?:e|ing))\b/.test(norm);
  const wantsStrength = /\b(?:strength|stronger|strong|lift(?:ing|s)?|resistance|full[\s-]?body|power)\b/.test(norm);
  const unsupportedSport = norm.match(/\b(cycling|biking|spin(?:ning)?|swimming|rowing|pilates|boxing|climbing)\b/);
  if (unsupportedSport) {
    notes.push(`Built-in programs cover strength, hypertrophy, run + lift, mobility, and express circuits (not dedicated ${unsupportedSport[1]}).`);
  }

  let goal: ProgramGoal | undefined;
  if (wantsHybrid || (wantsRun && (wantsStrength || wantsMuscle))) goal = "hybrid";
  else if (wantsRun && !wantsMobility && !wantsExpress) {
    goal = "hybrid";
    notes.push("Paired running with strength in Hybrid Run + Lift (no run-only template in the builder).");
  } else if (wantsMobility && (wantsStrength || wantsMuscle)) {
    goal = "strength";
    notes.push("You mentioned both strength and mobility — starting with Strength Foundation; switch to Move better in Adjust answers if you prefer floor mobility.");
  } else if (wantsMobility) goal = "mobility";
  else if (wantsExpress && !wantsStrength && !wantsMuscle) goal = "express";
  else if (wantsMuscle && wantsStrength) {
    goal = "strength";
    notes.push("You mentioned both strength and muscle — starting with Strength Foundation (switch to Build muscle for an Upper / Lower split).");
  } else if (wantsMuscle) goal = "muscle";
  else if (wantsStrength) goal = "strength";
  else if (wantsExpress) goal = "express";
  if (goal) matched.push(GOAL_LABELS[goal]);

  // 2. Experience level
  const notBeginner = /\bnot\s+(?:a\s+)?(?:beginner|new)\b/.test(norm);
  let level: ProgramLevel | undefined;
  if (/\b(?:advanced|experienced|train(?:ing)?\s+regularly|lift(?:ing)?\s+regularly|work(?:ing)?\s+out\s+regularly|seasoned|very\s+active)\b/.test(norm)) level = "regular";
  else if (/\b(?:intermediate|some\s+experience|moderately\s+active|get(?:ting)?\s+back\s+into|occasionally)\b/.test(norm)) level = "some";
  else if (!notBeginner && /\b(?:beginner|new\s+to|just\s+start(?:ing|ed)|starting\s+(?:out|over)|haven'?t\s+worked\s+out|out\s+of\s+shape|rusty|ease\s+(?:in|back)|first\s+time)\b/.test(norm)) level = "new";
  if (level) matched.push(LEVEL_LABELS[level]);

  // 3. Equipment
  const noDumbbells = /\b(?:no|without|don'?t\s+have(?:\s+any)?|zero)\s+(?:dumbbells?|dbs?|weights?|equipment)\b/.test(norm);
  const wantsDumbbells = !noDumbbells && /\b(?:dumbbells?|dbs?|free\s+weights?|hand\s+weights?|adjustable\s+weights?)\b/.test(norm);
  const wantsBodyweight = noDumbbells || /\b(?:body[\s-]?weight|no\s+equipment|without\s+(?:any\s+)?equipment|calisthenics|just\s+(?:a\s+)?mat|mat\s+only|hotel\s+room)\b/.test(norm);
  const gymAccess = !noDumbbells && norm.match(/\b(hotel\s+gym|full\s+gym|commercial\s+gym|home\s+gym)\b/);
  const unsupportedGear = norm.match(/\b(barbells?|kettlebells?|cables?|machines?|squat\s+rack|bench\s+press|smith\s+machine|resistance\s+bands?|bands?|pull[\s-]?up\s+bar|trx|gym)\b/);
  let equipment: Equipment | undefined;
  if (wantsDumbbells && wantsBodyweight) {
    equipment = "dumbbells";
    notes.push("You mentioned both dumbbells and bodyweight — set to Dumbbells; switch in Adjust answers anytime.");
  } else if (wantsDumbbells) equipment = "dumbbells";
  else if (wantsBodyweight) equipment = "bodyweight";
  else if (gymAccess) {
    equipment = "dumbbells";
    notes.push(`Matched ${gymAccess[1]} to dumbbell workouts (swap any movement in Train).`);
  } else if (unsupportedGear) {
    const bodySide = /\b(?:bands?|resistance\s+bands?|pull[\s-]?up\s+bar|trx)\b/.test(unsupportedGear[0]);
    equipment = bodySide ? "bodyweight" : "dumbbells";
    notes.push(`Built-in plans use dumbbells or bodyweight — previewing with ${bodySide ? "Bodyweight" : "Dumbbells"} (no ${unsupportedGear[0]} template yet).`);
  }
  if (goal === "mobility" && equipment === "dumbbells") {
    equipment = "bodyweight";
    notes.push("Mobility & Recovery uses bodyweight only.");
  }
  if (equipment) matched.push(equipment === "dumbbells" ? "Dumbbells" : "Bodyweight");

  // 4. Weekdays, exceptions, and flexible schedules
  const avoidSet = new Set<number>();
  let dayScan = norm.replace(NEGATED_WEEKENDS, () => { avoidSet.add(5); avoidSet.add(6); return " "; });
  dayScan = dayScan.replace(NEGATED_DAY_LIST, (_, listText: string) => {
    for (const token of listText.split(/\s*,\s*(?:or|and|nor)\s+|\s*(?:,|\/|&|\bor\b|\band\b|\bnor\b)\s*/)) {
      const idx = dayIndexOf(token.trim());
      if (idx >= 0) avoidSet.add(idx);
    }
    return " ";
  });

  const weekendsOnly = /\bweekends?\s+only\b/.test(dayScan);
  const everyOtherDay = /\bevery\s+other\s+day\b/.test(dayScan);
  const flexibleSchedule = /\b(?:flexible|any\s+days?|whatever\s+days?)\b/.test(norm);

  const namedSet = new Set<number>();
  if (/\bmwf\b|\bm(?:\s*[,/&-]\s*|\s+)w(?:\s*[,/&-]\s*|\s+)f\b/.test(dayScan)) { namedSet.add(0); namedSet.add(2); namedSet.add(4); }
  if (/\btu?(?:\s*[,/&-]\s*|\s+)th\b/.test(dayScan)) { namedSet.add(1); namedSet.add(3); }
  if (/\bweekends?\b/.test(dayScan)) { namedSet.add(5); namedSet.add(6); }
  for (const [re, idx] of DAY_TOKENS) { re.lastIndex = 0; if (re.test(dayScan)) namedSet.add(idx); }
  const namedWeekdays = [...namedSet].sort((a, b) => a - b);

  let days: ScheduleCount | undefined;
  const rangeMatch = norm.match(/\b([1-7])\s*(?:days?|times?|x(?!\s*\d))?\s*(?:-|to|or)\s*([1-7])\s*(?:days?|times?|x(?!\s*\d)|sessions?)(?:\s*(?:(?:a|per)\s*week|\/w(?:eek|k)|weekly))?\b/);
  const singleMatch = !rangeMatch
    ? norm.match(/\b([1-7])\s*(?:(?:days?|times?|sessions?|workouts?)(?:\s*(?:(?:a|per)\s*week|\/w(?:eek|k)|weekly))?|x(?!\s*\d)(?:\s*(?:(?:a|per)\s*week|\/w(?:eek|k)|weekly))?|(?:a|per)\s*week|\/w(?:eek|k))\b/)
    : null;
  if (rangeMatch) {
    const [a, b] = [Number(rangeMatch[1]), Number(rangeMatch[2])].sort((x, y) => x - y);
    days = clampCount(a);
    if (a !== b) notes.push(`You mentioned ${a}–${b} days a week — set to ${days} days; tap a day pill to change.`);
  } else if (singleMatch) {
    const rawCount = Number(singleMatch[1]);
    days = clampCount(rawCount);
    if (rawCount < 2) notes.push(`Programs start at 2 days a week (adjusted from ${rawCount}).`);
    else if (rawCount > 4) notes.push(`Programs support 2–4 days a week — set to 4 days with rest days built in (adjusted from ${rawCount}).`);
  } else if (/\b(?:every\s+day|daily)\b/.test(norm)) {
    days = 4;
    notes.push("Programs support 2–4 days a week — set to 4 days with rest days built in (adjusted from daily).");
  } else if (everyOtherDay) {
    days = 3;
    notes.push("Every other day — set to 3 spaced days; tap a day pill to adjust.");
  } else if (weekendsOnly) {
    days = 2;
  }

  let weekdays: number[] | undefined;
  let requestedSingleDay: number | undefined;
  if (namedWeekdays.length > 0) {
    if (days === undefined) {
      if (namedWeekdays.length >= 2 && namedWeekdays.length <= 4) {
        days = namedWeekdays.length as ScheduleCount;
        weekdays = namedWeekdays;
      } else if (namedWeekdays.length > 4) {
        days = 4;
        weekdays = namedWeekdays.slice(0, 4);
        notes.push(`Programs support up to 4 days a week — using ${formatDays(weekdays)}; toggle any day below.`);
      } else {
        requestedSingleDay = namedWeekdays[0];
      }
    } else if (namedWeekdays.length === days) {
      weekdays = namedWeekdays;
    } else if (namedWeekdays.length > days) {
      weekdays = namedWeekdays.slice(0, days);
      notes.push(`You said ${days} days and listed ${formatDays(namedWeekdays)} — using ${formatDays(weekdays)}; adjust anytime.`);
    } else {
      const filled = pickWeekdays(days, namedWeekdays, avoidSet);
      weekdays = filled.weekdays;
      notes.push(`Filled ${days} days including ${formatDays(namedWeekdays)} (${formatDays(weekdays)}).`);
    }
  }
  if (days !== undefined) matched.push(weekdays ? `${days} days (${formatDays(weekdays)})` : `${days} days/week`);
  else if (requestedSingleDay !== undefined) matched.push(`Includes ${WEEKDAY_SHORT[requestedSingleDay]}`);
  if (avoidSet.size > 0) matched.push(`Skipping ${formatDays([...avoidSet].sort((a, b) => a - b))}`);
  if (flexibleSchedule) notes.push("Flexible schedule — tap any day pill below to move sessions.");

  // 5. Session length & time of day
  const timeScan = norm.replace(NEGATED_TIME, " ");
  let timeOfDay: TimeOfDayPreference | undefined;
  if (/\b(?:early\s+)?mornings?\b|\bbefore\s+work\b|\b(?:5|6|7|8|9)(?::\d{2})?\s*am\b/.test(timeScan)) timeOfDay = "morning";
  else if (/\b(?:midday|noon|lunchtime|lunch\s+break|afternoons?)\b|\b(?:12|1|2|3|4)(?::\d{2})?\s*pm\b/.test(timeScan)) timeOfDay = "midday";
  else if (/\b(?:evenings?|nights?|after\s+work)\b|\b(?:5|6|7|8|9|10)(?::\d{2})?\s*pm\b/.test(timeScan)) timeOfDay = "evening";
  if (timeOfDay) {
    matched.push(TIME_OF_DAY_LABEL[timeOfDay]);
    notes.push(`Time preference: ${TIME_OF_DAY_LABEL[timeOfDay]} — noted for your routine.`);
  }
  let lengthMinutes: SessionLengthMinutes | undefined;
  const minRange = norm.match(/\b(\d{1,3})\s*(?:-|to|or)\s*(\d{1,3})\s*-?\s*(?:minutes?|mins?|min)\b/);
  const minSingle = !minRange ? norm.match(/\b(\d{1,3})\s*-?\s*(?:minutes?|mins?|min)\b/) : null;
  if (minRange) {
    const [lo, hi] = [Number(minRange[1]), Number(minRange[2])].sort((x, y) => x - y);
    if (lo >= 5 && hi <= 240) {
      const inBand = ([25, 35, 45] as const).find((m) => m >= lo && m <= hi);
      lengthMinutes = inBand ?? (hi < 25 ? 25 : lo > 45 ? 45 : 35);
      if (hi < 25) notes.push(`Shortest program session is 25 min (you mentioned ${lo}–${hi} min).`);
      else if (lo > 45) notes.push(`Longest program session is 45 min (you mentioned ${lo}–${hi} min).`);
      else if (lo !== hi) notes.push(`You mentioned ${lo}–${hi} min — set to ${lengthMinutes} min sessions.`);
      matched.push(`${lengthMinutes} min`);
    }
  } else if (minSingle) {
    const rawMin = Number(minSingle[1]);
    if (rawMin >= 5 && rawMin <= 240) {
      lengthMinutes = mapMinutes(rawMin, notes);
      matched.push(rawMin === lengthMinutes ? `${lengthMinutes} min` : `${lengthMinutes} min (from ${rawMin} min)`);
    }
  }

  const safety = detectSafety(norm);
  const hasConstraints = Boolean(goal || level || days !== undefined || weekdays || requestedSingleDay !== undefined
    || avoidSet.size > 0 || equipment || lengthMinutes !== undefined || timeOfDay !== undefined || flexibleSchedule);
  return { raw: trimmed, goal, level, days, weekdays, ...(namedWeekdays.length > 0 ? { explicitWeekdays: namedWeekdays } : {}),
    requestedSingleDay, avoidWeekdays: [...avoidSet].sort((a, b) => a - b),
    equipment, lengthMinutes, timeOfDay, ...(flexibleSchedule ? { flexibleSchedule: true } : {}), matched, notes, safety, hasConstraints };
}

/** Merges an incremental follow-up correction onto a previously parsed request without wiping prior constraints. */
export function refineProgramRequest(
  prev: AppliedProgramRequest,
  raw: string,
  context: BuilderContext,
  sourceTitle?: string,
): AppliedProgramRequest {
  const delta = parseProgramRequest(raw);
  if (delta.safety.level === "hold") return applyProgramRequest(raw, context, sourceTitle);
  if (!delta.hasConstraints) return { ...prev, parsed: { ...delta, hasConstraints: false }, canAutoReview: false };

  const avoidSet = new Set<number>([...prev.parsed.avoidWeekdays, ...delta.avoidWeekdays]);
  const explicit = delta.explicitWeekdays ?? [];
  for (const d of explicit) avoidSet.delete(d);
  if (delta.requestedSingleDay !== undefined) avoidSet.delete(delta.requestedSingleDay);

  const goal = delta.goal ?? prev.answers.goal;
  const level = delta.level ?? prev.answers.level;
  const days = delta.days ?? prev.answers.days;
  const equipment: Equipment = goal === "mobility" ? "bodyweight" : (delta.equipment ?? prev.answers.equipment);
  const lengthMinutes: SessionLengthMinutes = delta.lengthMinutes ?? prev.answers.lengthMinutes;

  let weekdays: number[];
  const notes = [...delta.notes];
  if (explicit.length >= days) {
    weekdays = explicit.slice(0, days);
  } else {
    const kept = (prev.answers.weekdays ?? defaultWeekdaysForCount(days)).filter((d) => !avoidSet.has(d));
    const required = [
      ...explicit,
      ...(delta.requestedSingleDay !== undefined ? [delta.requestedSingleDay] : []),
      ...kept,
    ];
    const filled = pickWeekdays(days, required, avoidSet);
    weekdays = filled.weekdays;
    if (filled.relaxedAvoid) notes.push("Some skipped days were needed to fit your weekly day count — toggle any day below.");
  }

  const timeOfDay = delta.timeOfDay ?? prev.parsed.timeOfDay;
  const sortedAvoid = [...avoidSet].sort((a, b) => a - b);
  const matched: string[] = [];
  if (delta.goal || prev.parsed.goal) matched.push(GOAL_LABELS[goal]);
  if (delta.level || prev.parsed.level) matched.push(LEVEL_LABELS[level]);
  if (delta.equipment || prev.parsed.equipment) matched.push(equipment === "dumbbells" ? "Dumbbells" : "Bodyweight");
  if (delta.days !== undefined || explicit.length > 0 || prev.parsed.days !== undefined || prev.parsed.weekdays) {
    matched.push(`${days} days (${formatDays(weekdays)})`);
  }
  if (sortedAvoid.length > 0) matched.push(`Skipping ${formatDays(sortedAvoid)}`);
  if (timeOfDay) matched.push(TIME_OF_DAY_LABEL[timeOfDay]);
  if (delta.lengthMinutes !== undefined || prev.parsed.lengthMinutes !== undefined) matched.push(`${lengthMinutes} min`);

  const mergedParsed: ParsedProgramRequest = {
    ...prev.parsed,
    raw: delta.raw,
    goal,
    level,
    days,
    weekdays,
    ...(explicit.length > 0 ? { explicitWeekdays: explicit } : {}),
    avoidWeekdays: sortedAvoid,
    equipment,
    lengthMinutes,
    timeOfDay,
    matched,
    notes,
    safety: delta.safety,
    hasConstraints: true,
  };
  return {
    parsed: mergedParsed,
    answers: { goal, level, days, equipment, lengthMinutes, weekdays, ...(sourceTitle ? { sourceTitle } : {}) },
    defaulted: prev.defaulted.filter((item) => {
      if (delta.goal && item.startsWith("Goal")) return false;
      if (delta.level && item.startsWith("Level")) return false;
      if ((delta.days !== undefined || explicit.length > 0) && item.includes("days")) return false;
      if (delta.equipment && (item === "Dumbbells" || item === "Bodyweight")) return false;
      if (delta.lengthMinutes !== undefined && item.endsWith("min")) return false;
      return true;
    }),
    canAutoReview: true,
  };
}

export function applyProgramRequest(raw: string, context: BuilderContext, sourceTitle?: string): AppliedProgramRequest {
  const parsed = parseProgramRequest(raw);
  const base = prefillAnswers(context, sourceTitle);
  const avoid = new Set(parsed.avoidWeekdays);

  // Conservative hold: never assign a loaded or high-impact plan automatically.
  if (parsed.safety.level === "hold") {
    const days: ScheduleCount = parsed.days ? (Math.min(parsed.days, 3) as ScheduleCount) : 2;
    const weekdays = parsed.weekdays && parsed.weekdays.length === days
      ? parsed.weekdays
      : pickWeekdays(days, parsed.requestedSingleDay !== undefined ? [parsed.requestedSingleDay] : [], avoid).weekdays;
    return {
      parsed,
      answers: { goal: "mobility", level: "new", days, equipment: "bodyweight", lengthMinutes: 25, weekdays, ...(sourceTitle ? { sourceTitle } : {}) },
      defaulted: [],
      canAutoReview: false,
    };
  }

  const goal = parsed.goal ?? base.goal;
  const level = parsed.level ?? base.level;
  const days = parsed.days ?? base.days;
  const equipment: Equipment = goal === "mobility" ? "bodyweight" : (parsed.equipment ?? base.equipment);
  const lengthMinutes: SessionLengthMinutes = parsed.lengthMinutes
    ?? (parsed.goal === "mobility" || parsed.goal === "express" ? 25 : base.lengthMinutes);

  let weekdays: number[];
  let notes = parsed.notes;
  if (parsed.weekdays && parsed.weekdays.length === days) {
    weekdays = parsed.weekdays;
  } else if (parsed.requestedSingleDay !== undefined || avoid.size > 0) {
    const filled = pickWeekdays(days, parsed.requestedSingleDay !== undefined ? [parsed.requestedSingleDay] : [], avoid);
    weekdays = filled.weekdays;
    if (filled.relaxedAvoid) notes = [...notes, "Some skipped days were needed to fit your weekly day count — toggle any day below."];
  } else {
    weekdays = base.weekdays?.length === days ? base.weekdays : defaultWeekdaysForCount(days);
  }

  const defaulted: string[] = [];
  if (!parsed.goal) defaulted.push(`Goal (${GOAL_LABELS[goal]})`);
  if (!parsed.level) defaulted.push(`Level (${LEVEL_LABELS[level]})`);
  if (parsed.days === undefined && !parsed.weekdays) defaulted.push(`${days} days (${formatDays(weekdays)})`);
  if (!parsed.equipment && goal !== "mobility") defaulted.push(equipment === "dumbbells" ? "Dumbbells" : "Bodyweight");
  if (parsed.lengthMinutes === undefined) defaulted.push(`${lengthMinutes} min`);

  return {
    parsed: notes === parsed.notes ? parsed : { ...parsed, notes },
    answers: { goal, level, days, equipment, lengthMinutes, weekdays, ...(sourceTitle ? { sourceTitle } : {}) },
    defaulted,
    canAutoReview: parsed.hasConstraints,
  };
}
