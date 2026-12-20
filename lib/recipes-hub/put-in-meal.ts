import type { ResolvedSlot } from "@/lib/types";

const MEAL_SLOT = /^meal-[1-6]$/;
export type DayChoice = { date: string; label: string; day: string; name: string };
export type SlotPlanStatus = "ready" | "loading" | "unknown";
export type SlotChoice = { slotId: string; label: string; time: string; planned: string | null; eaten: boolean };

export const localDate = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/** Calendar arithmetic at noon UTC so DST/timezone shifts never move the day. */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

const weekday = (date: string, style: "short" | "long") =>
  new Intl.DateTimeFormat("en-US", { weekday: style, timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

function dayChoice(date: string, today: string): DayChoice {
  const long = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T12:00:00Z`));
  const isToday = date === today;
  return { date, label: isToday ? "Today" : weekday(date, "short"), day: String(Number(date.slice(8))),
    name: isToday ? `Today, ${long}` : long };
}

export function dayChoices(today: string, count = 7, viewed?: string | null): DayChoice[] {
  const week = Array.from({ length: count }, (_, i) => dayChoice(addDays(today, i), today));
  return viewed && !week.some((d) => d.date === viewed) ? [dayChoice(viewed, today), ...week] : week;
}

export const dayName = (date: string, today: string) =>
  date === today ? "today" : date === addDays(today, 1) ? "tomorrow" : weekday(date, "long");

export function clock12(time: string): string {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`;
}

export const slotChoices = (slots: readonly Pick<ResolvedSlot, "slot" | "label" | "time" | "meal" | "eaten">[]): SlotChoice[] =>
  slots.filter((s) => MEAL_SLOT.test(s.slot))
    .map((s) => ({ slotId: s.slot, label: s.label || `Meal ${s.slot.slice(5)}`, time: s.time,
      planned: s.meal?.name?.trim() || null, eaten: s.eaten }))
    .sort((a, b) => a.time.localeCompare(b.time));

export function slotStateFor(choice: SlotChoice, status: SlotPlanStatus): string {
  if (choice.eaten) return "Eaten";
  if (status === "loading") return "Checking…";
  return choice.planned ?? (status === "unknown" ? "Status unknown" : "Empty");
}

export const slotState = (choice: SlotChoice) => slotStateFor(choice, "ready");

export function defaultSlot(choices: readonly SlotChoice[], wanted?: string | null, status: SlotPlanStatus = "ready"): string | null {
  const open = choices.filter((c) => !c.eaten);
  if (wanted && open.some((c) => c.slotId === wanted)) return wanted;
  return status === "ready" ? open.find((c) => c.planned === null)?.slotId ?? null : null;
}
