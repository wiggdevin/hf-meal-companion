/** One exercise or every run of an account, back to its first finished session, and the record that fell in one session. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WeightUnit } from "@/lib/health/units";
import { finishedWork, getSession, type FinishedWork } from "@/lib/server/training-sessions";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { fallen, inUnit, liftHistory, liftMeasures, runHistory, runMeasures, type Day, type LiftedSet, type Run, type TrainingHistory } from "@/lib/training/records";
import { activeMs, exerciseKey, liftedOf } from "@/lib/training/shared";

type Units = { weight: WeightUnit; distance: DistanceUnit };
const dayOf = <T>({ id, startedAt, tz }: Omit<Day<T>, "did">, did: T[]): Day<T> => ({ id, startedAt, tz, did });
const runs = (work: readonly FinishedWork[]) => work.map((w) => dayOf<Run>(w, [w])).reverse();
/** Under the key that a set is found by everywhere: case and spaces do not make another exercise of it. */
const lifts = (work: readonly Omit<FinishedWork, "metres" | "ms">[], exercise: string, unit: WeightUnit) => work.map((w) => dayOf<LiftedSet>(w,
  w.lifts.filter((x) => exerciseKey(x.exercise) === exerciseKey(exercise)).flatMap((x) => x.sets.map((s) => inUnit(s, unit))))).filter((d) => d.did.length > 0).reverse();

/** Without an exercise it is about every run. */
export async function trainingHistory(client: SupabaseClient, userId: string, exercise: string | null, { weight, distance }: Units): Promise<TrainingHistory> {
  const { work, unread } = await finishedWork(client, userId, exercise === null ? "run" : [exercise]);
  return exercise === null ? runHistory(runs(work), unread, distance) : liftHistory(lifts(work, exercise, weight), unread, weight);
}
/** One line. A session is measured by those that began before it, and without one of them there is no record. */
export async function sessionRecord(client: SupabaseClient, userId: string, id: string, { weight, distance }: Units): Promise<string | null> {
  const s = await getSession(client, userId, id), did = liftedOf(s), run = s.kind === "run";
  if (s.status !== "finished" || s.endedAt === null || (!run && did.length === 0)) return null;
  const { work } = await finishedWork(client, userId, run ? "run" : did.map((x) => x.exercise), s.startedAt);
  const found = run ? [fallen(dayOf<Run>(s, [{ metres: s.details.distanceM, ms: activeMs(s, new Date(s.endedAt)) }]), runs(work), runMeasures(distance))]
    : did.map(({ exercise }) => {
      const text = fallen(lifts([{ ...s, lifts: did }], exercise, weight)[0], lifts(work, exercise, weight), liftMeasures(weight));
      return text && `${exercise}. ${text}`;
    });
  const [first, ...more] = found.filter((x) => x !== null);
  return first ? `New record: ${first}${more.length > 0 ? ` And ${more.length} more.` : ""}` : null;
}
