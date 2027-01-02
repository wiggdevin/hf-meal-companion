import { z } from "zod";
import { stressLevels, resilienceLevels } from "@/lib/health/ring-signals";

const text = (size: number) => z.string().trim().min(1).max(size).regex(/^[^\p{Cc}\p{Cs}]*$/u);
const exercise = z.strictObject({
  name: text(100), sets: z.int().min(1).max(10), low: z.int().positive().max(300), high: z.int().positive().max(300),
  unit: z.enum(["reps", "per side", "seconds"]),
}).refine(e => e.low <= e.high && (e.unit === "seconds" || e.high <= 50));
const day = z.strictObject({
  weekday: z.int().min(0).max(6), name: text(40), kind: z.enum(["lift", "cardio", "rest"]),
  minutes: z.int().min(0).max(240), note: text(500), exercises: z.array(exercise).max(12),
}).refine(d => (d.kind === "lift") === (d.exercises.length > 0) &&
  new Set(d.exercises.map(e => e.name.toLowerCase())).size === d.exercises.length);
const record = z.strictObject({
  title: text(120), finding: text(800), source: text(80), date: z.iso.date(),
  status: z.enum(["reported", "unverified", "disputed"]),
});
const offer = z.strictObject({
  label:text(120), count:z.int().positive().max(100000), totalCents:z.int().positive().max(9999999),
  date:z.iso.date(), url:z.url({protocol:/^https$/}).max(600).refine(v=>{
    try { const u=new URL(v); return !u.username && !u.password && u.hostname.includes("."); }catch{return false;}
  }).optional(),
});
const item = z.strictObject({
  taken:z.array(z.iso.date()).max(120).refine(ds=>new Set(ds).size===ds.length).optional(),
  offers:z.array(offer).max(8).optional(),
  name: text(90), kind: z.enum(["medicine", "supplement"]), status: z.enum(["active", "planned", "stopped"]),
  note: text(180), date: z.iso.date(), pickup: z.boolean(),
}).refine(x=>x.kind==="supplement"||(!x.taken&&!x.offers)).refine(x => !x.pickup || (x.kind === "supplement" && x.status !== "stopped"));
const source = z.enum(["manual", "oura_csv", "oura_sync", "oura_json"]);
const minutes = z.int().min(0).max(1440).optional();
const score = z.int().min(0).max(100).optional();
const detail = z.strictObject({
  stressHigh: minutes, recoveryHigh: minutes, stressSummary: z.enum(stressLevels).optional(),
  resilience: z.enum(resilienceLevels).optional(), workoutCount: z.int().min(0).max(500).optional(),
  workoutMinutes: minutes, workoutCalories: z.number().min(0).max(30000).optional(),
  deep: minutes, light: minutes, rem: minutes, awake: minutes, efficiency: score,
  sleepScore: score, activityScore: score, tempDelta: z.number().min(-10).max(10).optional(),
  spo2: z.number().positive().max(100).optional(), respiratoryRate: z.number().positive().max(100).optional(),
});
export const nightSchema = z.strictObject({
  source, date: z.iso.date(), sleep: z.int().min(1).max(1440).nullable(), hrv: z.number().positive().max(500).nullable(),
  pulse: z.number().min(20).max(240).nullable(), readiness: z.int().min(0).max(100).nullable(),
  inBed: minutes, steps: z.int().min(0).max(250000).optional(), active: z.number().min(0).max(30000).optional(),
  detail: detail.optional(), hrvSource: source.optional(), pulseSource: source.optional(), sleepSource: source.optional(),
}).refine(x => [x.sleep,x.hrv,x.pulse,x.readiness,x.steps,x.active,x.inBed,...Object.values(x.detail ?? {})].some(n => n != null));

const date = z.iso.date();
export const dayEdit = z.discriminatedUnion("kind", [
  z.strictObject({kind:z.literal("target"),date,exercise:text(120),sets:z.int().min(1).max(10).optional(),
    reps:z.int().min(1).max(50).optional()}).refine(e=>e.sets !== undefined || e.reps !== undefined),
  z.strictObject({kind:z.literal("duration"),date,minutes:z.int().min(1).max(240)}),
  z.strictObject({kind:z.literal("swap"),date,exercise:text(120),replacement:text(120)}),
  z.strictObject({kind:z.literal("move"),date,to:date}),
]);
export const workoutEdit = z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("mode"),mode:z.enum(["usual","easy","short","rest"])}),
  ...dayEdit.options,
]);

export const snapshotSchema = z.strictObject({
  temporary: z.strictObject({kind:z.enum(["away","light","break"]),from:z.iso.date(),through:z.iso.date()})
    .refine(t=>t.from<=t.through && Date.parse(t.through)-Date.parse(t.from)<=27*86400000).optional(),
  workoutEdits: z.array(z.strictObject({base:text(3500),edit:dayEdit})).max(64).optional(),
  adjustment: z.strictObject({date:z.iso.date(),mode:z.enum(["easy","short","rest"])}).optional(),
  version: z.literal(1), start: z.iso.date(), name: text(46),
  days: z.array(day).max(7), records: z.array(record).max(300), items: z.array(item).max(50),
  habits: z.array(text(400)).max(24), nights: z.array(nightSchema).max(120),
}).refine(s => new Set(s.days.map(d => d.weekday)).size === s.days.length &&
  new Set(s.nights.map(n => n.date)).size === s.nights.length);
export type Snapshot = z.infer<typeof snapshotSchema>;
export type Night = z.infer<typeof nightSchema>;
export const editSchema = z.strictObject({ baseRev: z.int().min(0).max(2147483646), snapshot: snapshotSchema.nullable() });
export function emptySnapshot(today: string): Snapshot {
  return { version: 1, start: today, name: "My routine", days: [], records: [], habits: [], items: [], nights: [] };
}
