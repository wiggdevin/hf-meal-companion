import { z } from "zod";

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
const item = z.strictObject({
  name: text(90), kind: z.enum(["medicine", "supplement"]), status: z.enum(["active", "planned", "stopped"]),
  note: text(180), date: z.iso.date(), pickup: z.boolean(),
}).refine(x => !x.pickup || (x.kind === "supplement" && x.status !== "stopped"));
const night = z.strictObject({
  source: z.enum(["manual","oura_csv"]), date: z.iso.date(), sleep: z.int().min(1).max(1440).nullable(), hrv: z.number().positive().max(500).nullable(),
  pulse: z.number().min(20).max(240).nullable(), readiness: z.int().min(0).max(100).nullable(),
}).refine(x => [x.sleep,x.hrv,x.pulse,x.readiness].some(n => n !== null));

export const snapshotSchema = z.strictObject({
  adjustment: z.strictObject({date:z.iso.date(),mode:z.enum(["easy","short","rest"])}).optional(),
  version: z.literal(1), start: z.iso.date(), name: text(46),
  days: z.array(day).max(7), records: z.array(record).max(300), items: z.array(item).max(50),
  habits: z.array(text(400)).max(24), nights: z.array(night).max(120),
}).refine(s => new Set(s.days.map(d => d.weekday)).size === s.days.length &&
  new Set(s.nights.map(n => n.date)).size === s.nights.length);
export type Snapshot = z.infer<typeof snapshotSchema>;
export type Night = z.infer<typeof night>;
export const editSchema = z.strictObject({ baseRev: z.int().min(0).max(2147483646), snapshot: snapshotSchema.nullable() });
export function emptySnapshot(today: string): Snapshot {
  return { version: 1, start: today, name: "My routine", days: [], records: [], habits: [], items: [], nights: [] };
}
