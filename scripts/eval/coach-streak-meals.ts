import type { SupabaseClient } from "@supabase/supabase-js";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { calendarDateRange, shiftCalendarDate } from "@/lib/dates/range";
import { componentFromCatalog } from "@/lib/plan/catalog-component";
import { check, errMsg, unwrap } from "./_shared";
import type { Assertion } from "./coach-streak-state";

type MealAction = Extract<CoachAction, { kind: "set_slot_meal" | "log_meal" }>;
type PlanRow = { local_date: string; day_type_override: string | null; floor_day: boolean;
  swaps: unknown; slot_notes: unknown; item_overrides: Record<string, unknown>; rev: number };
export type ProviderSpend = { totalUsd: number; providers: { provider: string; calls: number; costUsd: number; modelIds: string[] }[] };

const GENERIC_TITLE = /^(?:snack|breakfast|lunch|dinner|meal(?:\s*[·-]\s*|\s+)\d+)/i;
const rangeDates = (from: string, through: string, weekdays?: number[]) => {
  const r = calendarDateRange(from, through, weekdays);
  return r.ok ? r.dates : [];
};
const nextWeekday = (today: string, wd: number) =>
  shiftCalendarDate(today, ((wd - new Date(`${today}T12:00:00.000Z`).getUTCDay() + 7) % 7) || 7);
const sameDates = (a: string[] | undefined, b: string[]) =>
  Array.isArray(a) && a.length <= 31 && a.length === b.length && a.every((d, i) => d === b[i]);
const kcalOf = (action: MealAction | null): number | null => {
  if (!action) return null;
  const vals = action.items.map((i) => (i.kcalPer100g === null ? null : (i.kcalPer100g * i.grams) / 100));
  return vals.some((v) => v === null) ? null : Math.round(vals.reduce<number>((s, v) => s + (v ?? 0), 0));
};
const planRow = async (db: SupabaseClient, userId: string, date: string): Promise<PlanRow | null> =>
  unwrap(await db.from("plan_days").select("local_date,day_type_override,floor_day,swaps,slot_notes,item_overrides,rev")
    .eq("user_id", userId).eq("local_date", date).maybeSingle()) as PlanRow | null;

export function mealCaseAssertions(
  caseId: string, response: CoachTurnResponse, today: string, materializedTitle: string | null = null,
): Assertion[] {
  if (caseId === "meals-p2-future-breakfast") {
    const exp = "Sourdough toast, bacon & eggs", reply = response.messages.at(-1)?.content ?? "";
    return [check("C9 future plan materialized", materializedTitle === exp, { expected: exp, actual: materializedTitle }),
      check("C9 future plan reported", reply.toLocaleLowerCase().includes(exp.toLocaleLowerCase()), { expected: exp, actual: reply })];
  }
  const specs: Record<string, { kind: MealAction["kind"]; slot: string; title: string; dates?: string[];
    kcal: { min: number; max: number } }> = {
    "meals-p1-month-breakfast": { kind: "set_slot_meal", slot: "meal-1", title: "Sourdough toast, bacon & eggs",
      dates: rangeDates(today, shiftCalendarDate(today, 30)), kcal: { min: 570, max: 700 } },
    "meals-p3-next-tuesday-lunch": { kind: "set_slot_meal", slot: "meal-2", title: "Grilled chicken & rice",
      dates: [nextWeekday(today, 2)], kcal: { min: 250, max: 450 } },
    "meals-p4-spaghetti-snack": { kind: "log_meal", slot: "snack", title: "Spaghetti bolognese", kcal: { min: 350, max: 600 } },
    "meals-p6-weekday-oatmeal": { kind: "set_slot_meal", slot: "meal-1", title: "Oatmeal with blueberries",
      dates: rangeDates(today, shiftCalendarDate(today, 13), [1, 2, 3, 4, 5]), kcal: { min: 150, max: 400 } } };
  const exp = specs[caseId];
  if (!exp) return [];
  const actions = response.actions.filter((a): a is MealAction => a.kind === "set_slot_meal" || a.kind === "log_meal");
  const action = actions.length === 1 ? actions[0] : null, title = action?.title ?? "", kcal = kcalOf(action);
  return [check("C9 meal action", action?.kind === exp.kind, { expected: exp.kind, actual: action?.kind ?? null }),
    check("C9 meal slot", action?.slot === exp.slot, { expected: exp.slot, actual: action?.slot ?? null }),
    check("C9 dish title", title === exp.title && !GENERIC_TITLE.test(title), { expected: exp.title, actual: title }),
    ...(exp.dates ? [check("C9 selected dates", action?.kind === "set_slot_meal" && sameDates(action.dates, exp.dates),
      { expected: exp.dates, actual: action?.kind === "set_slot_meal" ? action.dates : null })] : []),
    check("C9 calorie range", kcal !== null && kcal >= exp.kcal.min && kcal <= exp.kcal.max, { expected: exp.kcal, actual: kcal })];
}

export async function userStateSnapshot(db: SupabaseClient, userId: string): Promise<string> {
  const [plans, logs] = await Promise.all([
    db.from("plan_days").select("local_date,item_overrides,rev").eq("user_id", userId).order("local_date"),
    db.from("log_entries").select("id,local_date,slot,title,rev,deleted_at").eq("user_id", userId).order("id"),
  ]);
  return JSON.stringify({ plans: unwrap(plans) ?? [], logs: unwrap(logs) ?? [] });
}

export async function materializePhoneMeal(
  h: { db: SupabaseClient; client: SupabaseClient; userId: string },
  action: Extract<MealAction, { kind: "set_slot_meal" }>,
): Promise<Assertion> {
  try {
    const dates = action.dates ?? [];
    const components = action.items.map((i) => componentFromCatalog(i.name, {
      energy_kcal: i.kcalPer100g, protein: i.proteinPer100g, carbohydrate: i.carbsPer100g, fat_total: i.fatPer100g,
    }, i.grams));
    for (const date of dates) {
      const cur = await planRow(h.db, h.userId, date);
      const override = { baseMealId: `coach-${action.slot}`, title: action.title, components };
      const res = unwrap(await h.client.rpc("apply_sync_op", {
        p_user_id: h.userId,
        p_op: { op_id: crypto.randomUUID(), entity: "plan_days", entity_id: date, kind: cur ? "update" : "create",
          base_rev: cur?.rev ?? null, client_ts: new Date().toISOString(),
          payload: { day_type_override: cur?.day_type_override ?? null, floor_day: cur?.floor_day ?? false,
            swaps: cur?.swaps ?? {}, slot_notes: cur?.slot_notes ?? {},
            item_overrides: { ...(cur?.item_overrides ?? {}), [action.slot]: override } } },
      }));
      if ((res as { status?: string } | null)?.status !== "applied") throw new Error(`plan_days sync returned ${JSON.stringify(res)}`);
    }
    const rows = await Promise.all(dates.map((d) => planRow(h.db, h.userId, d)));
    const saved = rows.every((r) => { const o = r?.item_overrides?.[action.slot] as { title?: unknown; components?: unknown };
      return o?.title === action.title && Array.isArray(o.components) && o.components.length === action.items.length; });
    return check("C9 phone-side materialization", saved, { dates: dates.length, title: action.title, slot: action.slot });
  } catch (e) { return check("C9 phone-side materialization", false, errMsg(e)); }
}

export const materializedMealTitle = async (db: SupabaseClient, userId: string, date: string, slot: string) => {
  const title = ((await planRow(db, userId, date))?.item_overrides?.[slot] as { title?: unknown } | undefined)?.title;
  return typeof title === "string" ? title : null;
};

export async function providerSpend(db: SupabaseClient, userId: string): Promise<ProviderSpend> {
  const rows = unwrap(await db.from("ai_calls").select("provider,model_id,cost_estimate").eq("user_id", userId)) ?? [];
  const g = new Map<string, { calls: number; costUsd: number; modelIds: Set<string> }>();
  for (const r of rows) {
    const p = String(r.provider ?? "unknown"), v = g.get(p) ?? { calls: 0, costUsd: 0, modelIds: new Set<string>() };
    v.calls++; v.costUsd += Number(r.cost_estimate ?? 0); if (r.model_id) v.modelIds.add(String(r.model_id)); g.set(p, v);
  }
  const providers = [...g].map(([provider, v]) => ({ provider, calls: v.calls, costUsd: v.costUsd,
    modelIds: [...v.modelIds].sort() })).sort((a, b) => a.provider.localeCompare(b.provider));
  return { totalUsd: providers.reduce((s, v) => s + v.costUsd, 0), providers };
}
