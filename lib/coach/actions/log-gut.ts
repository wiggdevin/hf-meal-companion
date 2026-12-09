/**
 * `log_gut`: a gut check-in (good, iffy or flare) for one day (F-031). Only the person's tap on the
 * `gut_checkin` card makes one (components/coach/blocks/gut_checkin.tsx). The prompt never offers
 * this kind, and one the model emits anyway is refused at grounding with a pointer to the card, so
 * no reply can log a check-in by itself. `state` travels in `stringArgs`: no named provider key is
 * spent (wire-fields.ts's 30-property budget). The note is never the coach's: a check-in keeps
 * whatever note the day already has.
 */

import { z } from "zod";
import {
  describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase,
} from "@/lib/coach/actions/fields";
import { clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { GUT_STATES, type GutState } from "@/lib/coach/blocks/gut-checkin";

const LABEL: Record<GutState, string> = { good: "good", iffy: "iffy", flare: "flare" };

const input = z.object({ kind: z.literal("log_gut"),
  date: localDate().optional(),
  state: z.enum(GUT_STATES) });

type Types = {
  kind: "log_gut";
  input: z.infer<typeof input>;
  action: GroundedBase & { kind: "log_gut"; date: string; state: GutState };
  /**
   * Phone-only Undo (lib/coach/undo-types.ts): while the day's row is still at `rev`, the revision
   * the tap wrote, it puts back `previous`, or removes the check-in when the day had none.
   */
  token: { kind: "log_gut"; date: string; applied: GutState; previous: GutState | null; rev: number };
};

/** The reply line for a check-in the model tried to log: the card is how it is logged. */
export const GUT_CARD_TAP = "Tap good, iffy or flare on the card to log it.";
/** The same, when another block held the reply's one slot and the card could not be shown. */
export const GUT_CARD_ABSENT = "I could not show the check-in card here. Ask me for a gut check-in to log one.";

export const logGut: ActionSpec<Types> = {
  kind: "log_gut",
  input,
  wire: {
    named: ["date"],
    strings: ["state"],
    fields: { state: describedEnum(GUT_STATES) },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("log_gut"),
    date: z.string().regex(LOCAL_DATE), state: z.enum(GUT_STATES) }),
  ground: async () => clarify(GUT_CARD_TAP),
  history: (action) => ` ${action.date} ${action.state}`,
  card: {
    title: (action) => `Logged gut check-in: ${LABEL[action.state]}`,
    pending: (action) => `Logging gut check-in: ${LABEL[action.state]}`,
    lines: () => [],
  },
};
