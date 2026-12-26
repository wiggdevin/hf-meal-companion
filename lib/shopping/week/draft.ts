import { defaultShoppingDraft, type ShoppingDraft } from "@/lib/shopping/contracts";
import { loadStore } from "@/lib/store";
import { cookingEffortFromDietPrefs } from "@/lib/sync/user-settings";

export const dateInZone = (tz: string) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const val = (k: string) => parts.find((p) => p.type === k)?.value ?? "";
  return `${val("year")}-${val("month")}-${val("day")}`;
};
/** A new list as it starts: today and the six days after it, for one person, with the cooking effort from the diet settings. */
export function newShoppingDraft(): ShoppingDraft {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const effort = cookingEffortFromDietPrefs(loadStore().settings.dietPrefs);
  return { ...defaultShoppingDraft(dateInZone(tz), tz), effort: effort === "none" || effort === "minimal" ? effort : "standard" };
}
