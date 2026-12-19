import type { DeriveTargetRevisionInput } from "@/lib/profile/derive";

/** Body profile so the RPC floors before a queued settings op lands; kept out of targets.ts (lib/tdee.test.ts). */
export const floorProfileOf = (s: DeriveTargetRevisionInput["settings"]) => (
  { sex: s.sex, birth_year: s.birthYear, height_cm: s.heightCm, weight_kg: s.weightKg, goal: s.goal }
);
