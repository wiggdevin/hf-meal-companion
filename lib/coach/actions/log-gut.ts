// log_gut: created only by tapping the gut_checkin card; model-emitted ones clarify instead.
import { z } from "zod";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { GUT_STATES, type GutState } from "@/lib/coach/blocks/gut-checkin";

const input = z.object({ kind: z.literal("log_gut"), date: localDate().optional(), state: z.enum(GUT_STATES) });
type Types = {
  kind: "log_gut"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "log_gut"; date: string; state: GutState };
  token: { kind: "log_gut"; date: string; applied: GutState; previous: GutState | null; rev: number };
};

export const GUT_CARD_TAP = "Tap good, iffy or flare on the card to log it.";
export const GUT_CARD_ABSENT = "I could not show the check-in card here. Ask me for a gut check-in to log one.";

export const logGut: ActionSpec<Types> = {
  kind: "log_gut", input,
  wire: { named: ["date"], strings: ["state"], fields: { state: describedEnum(GUT_STATES) } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("log_gut"), date: z.string().regex(LOCAL_DATE), state: z.enum(GUT_STATES) }),
  ground: async () => clarify(GUT_CARD_TAP),
  history: (a) => ` ${a.date} ${a.state}`,
  card: { title: (a) => `Logged gut check-in: ${a.state}`, pending: (a) => `Logging gut check-in: ${a.state}`, lines: () => [] },
};
