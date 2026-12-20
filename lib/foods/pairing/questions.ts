/** Frozen `pair_plausibility` question set (D0 catalog food names and occasion only). */
import type { NoulQuestion } from "@/lib/ai/jev-types";

export const PAIR_PROMPT_VERSION = "pair-prompt-1";
export const PAIR_RUBRIC_VERSION = "pair-rubric-1";
export const PAIR_OCCASIONS = { breakfast: "breakfast", main: "lunch or dinner", snack: "snack" } as const;
export type PairOccasion = (typeof PAIR_OCCASIONS)[keyof typeof PAIR_OCCASIONS];
export type PairItem = { id: string; anchor: string; sides: readonly string[]; occasion: PairOccasion };

export const PAIR_QUESTION: NoulQuestion = {
  type: "noul",
  instructions: "Is serving the listed side food or foods together with the anchor food, on one plate or in one "
    + "meal at the stated occasion, a normal, commonly eaten combination?",
  criteria: {
    true: "People commonly eat these foods together at this occasion, in at least one widely eaten cuisine; "
      + "nothing about the combination would seem odd to someone who eats that way.",
    false: "The combination is unusual, clashing, or not eaten together at this occasion in any widely eaten cuisine.",
  },
};

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ,'()%/&.-]{0,79}$/u;
const ID = /^[a-z0-9][a-z0-9_-]{0,95}$/;

export function pairItemState(item: PairItem): { anchor: string; sides: string[]; occasion: PairOccasion } {
  if (!ID.test(item.id)) throw new Error("pair item id must be a short slug");
  if (!NAME.test(item.anchor) || !item.sides.length || item.sides.length > 3 || !item.sides.every((s) => NAME.test(s))) {
    throw new Error("pair item names must be catalog food names");
  }
  if (!Object.values(PAIR_OCCASIONS).includes(item.occasion)) throw new Error("pair item occasion is not a stated occasion");
  return { anchor: item.anchor, sides: [...item.sides], occasion: item.occasion };
}

export const pairItemQuestion = (id: string): NoulQuestion => ({
  ...PAIR_QUESTION, instructions: `Evaluate only state.items[${JSON.stringify(id)}]. ${PAIR_QUESTION.instructions}`,
});
