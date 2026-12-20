import type { SensoryTag } from "@/lib/foods/universe/vocabulary";

export type UniverseSeed = { id: string; fdcId: number; sensory: readonly SensoryTag[]; countable: boolean };

export const seed = (id: string, fdcId: number, sensory: readonly SensoryTag[] = [], countable = true): UniverseSeed =>
  ({ id, fdcId, sensory, countable });
