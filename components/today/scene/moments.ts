/** Idle pond moments; `tummy` only plays on double tap, never automatically. */
export type MomentPose = "rockthrow-windup" | "rockthrow-release" | "dance-1" | "dance-2" | "workout-lift" | "workout-flex"
  | "tummy-round" | "tummy-suck" | "stick-1" | "stick-2";
export type MomentKey = "pebble" | "dance" | "workout" | "tummy" | "swim" | "doodle" | "spin";
type Moment = { key: MomentKey; frames: { pose: MomentPose; ms: number }[]; swimMs?: number; spin?: boolean; line: string };

const repeat = <T,>(items: T[], times: number): T[] => Array.from({ length: times }, () => items).flat();

export const MOMENTS: Record<MomentKey, Moment> = {
  pebble: { key: "pebble", line: "Sprout skips a pebble.",
    frames: [{ pose: "rockthrow-windup", ms: 480 }, { pose: "rockthrow-release", ms: 900 }] },
  dance: { key: "dance", line: "Sprout dances on the rock.",
    frames: repeat([{ pose: "dance-1" as const, ms: 380 }, { pose: "dance-2" as const, ms: 380 }], 4) },
  workout: { key: "workout", line: "Sprout squeezes in a quick workout.",
    frames: [{ pose: "workout-lift", ms: 1500 }, { pose: "workout-flex", ms: 1400 }] },
  tummy: { key: "tummy", line: "Sprout pats its tummy.",
    frames: [{ pose: "tummy-round", ms: 1800 }, { pose: "tummy-suck", ms: 1500 }] },
  swim: { key: "swim", line: "Sprout goes for a swim.", frames: [], swimMs: 4600 },
  doodle: { key: "doodle", line: "Sprout doodles in the moss with a twig.",
    frames: repeat([{ pose: "stick-1" as const, ms: 800 }, { pose: "stick-2" as const, ms: 800 }], 3) },
  spin: { key: "spin", line: "Sprout does a little spin on the rock.", frames: [{ pose: "dance-1", ms: 1600 }], spin: true },
};

export const MOMENT_KEYS = Object.keys(MOMENTS) as MomentKey[];
export const AUTO_MOMENTS: MomentKey[] = MOMENT_KEYS.filter((key) => key !== "tummy");
export const nextMomentIn = (random = Math.random) => 40_000 + random() * 30_000;
export function pickMoment(last: MomentKey | null, random = Math.random): MomentKey {
  const pool = AUTO_MOMENTS.filter((key) => key !== last);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}
export const momentLength = (moment: Moment): number =>
  moment.swimMs ?? moment.frames.reduce((sum, frame) => sum + frame.ms, 0);
export function momentPose(moment: Moment, elapsed: number): MomentPose | null {
  let at = 0;
  for (const frame of moment.frames) { at += frame.ms; if (elapsed < at) return frame.pose; }
  return null;
}
