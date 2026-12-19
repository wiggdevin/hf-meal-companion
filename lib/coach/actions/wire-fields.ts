// Shared named keys on the provider's flat action object (capped at 30 properties for Gemini).
import { z } from "zod";
import { LOG_SLOT_IDS } from "@/lib/coach/actions/fields";

type NamedWireField = { provider: z.ZodType; lenient?: z.ZodType };
const name = () => z.string().max(120);
const amount = () => z.number().min(0).max(2000);

export const NAMED_WIRE_FIELDS = {
  date: { provider: z.string() }, from: { provider: z.string() }, through: { provider: z.string() },
  weekdays: { provider: z.array(z.number().int().min(0).max(6)).max(7) },
  title: { provider: z.string().max(120) }, slot: { provider: z.enum(LOG_SLOT_IDS) },
  items: {
    provider: z.array(z.object({ name: name(), grams: amount() })).max(8),
    lenient: z.array(z.object({ name: name().optional(), grams: amount().optional() })).max(8),
  },
  item: {
    provider: z.object({ name: name(), grams: amount() }),
    lenient: z.object({ name: name().optional(), grams: amount().optional() }),
  },
  name: { provider: name() }, grams: { provider: amount() }, entryId: { provider: z.string().max(64) },
} as const satisfies Record<string, NamedWireField>;

export type NamedWireKey = keyof typeof NAMED_WIRE_FIELDS;
