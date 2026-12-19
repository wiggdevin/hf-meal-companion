/** Canonical snake_case log-commit contract shared by client and server (pure, no I/O). */
import { z } from "zod";
import type { Snapshot } from "@/lib/nutrients/snapshot";
import type { NutrientTotal } from "@/lib/nutrients/totals";
import type { SlotId } from "@/lib/types";

const SLOT_IDS = ["coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate"] as const satisfies readonly SlotId[];
const COMMIT_SLOT_IDS = [...SLOT_IDS, "snack"] as const;
const METHODS = ["search", "plan", "text", "voice", "label", "photo", "barcode"] as const;
const DRAFT_METHODS: readonly string[] = ["voice", "label", "photo"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const NUTRIENT_KEY = /^[a-z][a-z0-9_]{0,39}$/;

export const isCommitSlot = (value: unknown): value is (typeof COMMIT_SLOT_IDS)[number] =>
  typeof value === "string" && (COMMIT_SLOT_IDS as readonly string[]).includes(value);

export type LogItemInput = {
  id: string; seq: number; food_ref_id: string; qty: number; unit: string; grams: number | null;
  per_unit?: Record<string, number> | null; portion_id?: number | null; food_revision_id?: number | null;
  was_edited?: boolean; confidence?: number;
};

export type LabelFoodWire = {
  name: string; brand?: string; per100g: Record<string, number | null>;
  ingredientsText?: string; allergenTags: string[];
};

export type LogCommitRequest = {
  entry_id: string; base_rev?: number; eaten_at: string; tz: string; local_date: string;
  slot: SlotId | "snack"; method: (typeof METHODS)[number]; draft_id?: string;
  save_label_as_food?: boolean; label_food?: LabelFoodWire; thumbnail_path?: string;
  title?: string | null; note?: string; items: LogItemInput[];
};

export type DayTotals = { local_date: string; nutrients: NutrientTotal[]; micro_coverage_pct: number };
export type LogEntity = Record<string, unknown>;

export type LogCommitResponse = {
  status: "ok"; entry_id: string; rev: number; user_food_id?: string; replayed?: true;
  items: {
    id: string; entry_id: string; seq: number; food_ref_id: string; qty: number; unit: string;
    grams: number | null; portion_id: number | null; food_revision_id: number | null;
    was_edited: boolean; confidence: number | null; snapshot: Snapshot; nutrition_partial?: boolean | null;
  }[];
  totals: DayTotals;
  flagged?: { path: string; message: string }[];
  partial_nutrition?: {
    path: string; item_id: string | null; seq: number | null; food_ref_id: string;
    coverage: number | null; source: "recorded" | "derived" | "unchecked";
  }[];
  nutrition_unchecked?: true;
};

export type LogCommitFailure =
  | { status: "conflict"; current_rev: number; entity: LogEntity }
  | { status: "deleted"; deleted_at: string }
  | { status: "gone" }
  | { status: "stale_revision"; food_ref_id: string; revision_id: number }
  | { status: "invalid"; issues: { path: string; message: string }[] };

export const logItemInputSchema: z.ZodType<LogItemInput> = z.object({
  id: z.string().regex(UUID, "must be a uuid"),
  seq: z.number().int().min(0),
  food_ref_id: z.string().regex(UUID, "must be a uuid"),
  qty: z.number().gt(0, "must be greater than 0"),
  unit: z.string().min(1).max(32),
  grams: z.number().gt(0, "must be greater than 0").nullable(),
  per_unit: z.record(z.string().regex(NUTRIENT_KEY, "must be a nutrient code"), z.number().finite().min(0)).nullish(),
  portion_id: z.number().int().nullish(),
  food_revision_id: z.number().int().nullish(),
  was_edited: z.boolean().optional(),
  confidence: z.number().min(0).max(1).optional(),
}).superRefine((item, ctx) => {
  if (item.grams === null) {
    if (item.food_revision_id != null) ctx.addIssue({ code: "custom", path: ["food_revision_id"], message: "an item with unknown grams names no catalog revision" });
    if (item.portion_id != null) ctx.addIssue({ code: "custom", path: ["portion_id"], message: "an item with unknown grams names no portion" });
    if (item.unit === "g") ctx.addIssue({ code: "custom", path: ["unit"], message: "grams of unknown mass is not a unit" });
  } else if (item.per_unit != null) {
    ctx.addIssue({ code: "custom", path: ["per_unit"], message: "per_unit is only sent with unknown grams" });
  }
  if (item.per_unit != null && Object.keys(item.per_unit).length > 60) {
    ctx.addIssue({ code: "custom", path: ["per_unit"], message: "too many nutrients" });
  }
}) as z.ZodType<LogItemInput>;

export const unknownMassRefIssues = (items: readonly LogItemInput[], kindOf: (refId: string) => string | undefined) =>
  items.flatMap((item, i) => item.grams === null && kindOf(item.food_ref_id) !== "user"
    ? [{ path: `items.${i}.grams`, message: "an unknown mass is only for the account's own food, never a catalog food" }] : []);

export function localDateFor(eatenAt: string, tz: string): string | null {
  const at = new Date(eatenAt);
  if (Number.isNaN(at.getTime())) return null;
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at); }
  catch { return null; }
}

export const logCommitRequestSchema: z.ZodType<LogCommitRequest> = z.object({
  entry_id: z.string().regex(UUID, "must be a uuid"),
  base_rev: z.number().int().min(1).optional(),
  eaten_at: z.string().regex(ISO_INSTANT, "must be an ISO 8601 instant with an offset"),
  tz: z.string().min(1).max(64),
  local_date: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD"),
  slot: z.enum(COMMIT_SLOT_IDS),
  method: z.enum(METHODS),
  draft_id: z.string().regex(UUID, "must be a uuid").optional(),
  save_label_as_food: z.boolean().optional(),
  title: z.string().trim().min(1, "must not be empty").max(80, "must be 80 characters or fewer").nullable().optional(),
  note: z.string().max(2000).optional(),
  items: z.array(logItemInputSchema).min(1).max(30),
}).superRefine((value, ctx) => {
  const seen = new Set<number>();
  for (const item of value.items) {
    if (seen.has(item.seq)) { ctx.addIssue({ code: "custom", path: ["items"], message: "seq must be unique within an entry" }); break; }
    seen.add(item.seq);
  }
  const resolved = localDateFor(value.eaten_at, value.tz);
  if (resolved === null) ctx.addIssue({ code: "custom", path: ["tz"], message: "unknown time zone" });
  else if (resolved !== value.local_date) ctx.addIssue({ code: "custom", path: ["local_date"], message: "local_date does not match eaten_at in tz" });
  if (DRAFT_METHODS.includes(value.method) && !value.draft_id) ctx.addIssue({ code: "custom", path: ["draft_id"], message: `method '${value.method}' needs a draft_id` });
  if (value.save_label_as_food && value.method !== "label") ctx.addIssue({ code: "custom", path: ["save_label_as_food"], message: "save_label_as_food needs method 'label'" });
}) as z.ZodType<LogCommitRequest>;

export const issuesFrom = (error: z.ZodError) => error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
export { opIdFor } from "@/lib/log/op-id";
