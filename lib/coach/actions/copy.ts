// Pure wording helpers shared by coach action cards.
export const slotName = (slot: string): string =>
  slot.replace("meal-", "meal ").replace("pouches-pre", "pre-training carbs")
    .replace("post-refuel", "post-training refuel").replace("hot-chocolate", "hot chocolate");
export function dayLabel(date: string): string {
  const parsed = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date
    : parsed.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}
export const weekdayName = (date: string): string => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
export const displayName = (name: string): string => (name ? name[0].toLocaleUpperCase() + name.slice(1) : name);
export const placeOf = (m: { date: string; slot: string }) => `${slotName(m.slot).replace("meal", "Meal")} on ${dayLabel(m.date)}`;
export const countMeals = (n: number) => (n === 1 ? "1 meal" : `${n} meals`);
export type LeftOut = { place: string; why: string };
/** One sentence for each reason, with all the places that it holds for. */
export const leftOut = (rows: readonly LeftOut[]): string[] => [...new Set(rows.map((r) => r.why))]
  .map((why) => `I left out ${rows.filter((r) => r.why === why).map((r) => r.place).join("; ")}: ${why}.`);
export const direction = (minutes: number): string => (minutes > 0 ? `${minutes} min later` : `${Math.abs(minutes)} min earlier`);
export const itemLine = (item: { name: string; grams: number }): string => `${item.name} ${Math.round(item.grams)} g`;
