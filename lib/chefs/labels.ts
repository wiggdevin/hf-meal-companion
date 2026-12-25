/** Words for the chef pages. A check is named for what was looked at, never as a promise about a meal. */
import type { CheckKind, ChefListing, ChefService } from "./types";

export const CHECK_LABELS: Record<CheckKind, string> = {
  identity: "ID", food_safety: "Food safety certificate", kitchen: "Kitchen permit", insurance: "Liability insurance",
  background: "Background check", tasting: "Tasting",
};
/** Where a chef cooks, in the chef's own pages. */
export const COOKS_AT: Record<ChefService, string> = { home: "At the customer's home", delivery: "In a licensed kitchen" };
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export const dayText = (iso: string) => day.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const priceText = ({ weekFrom, weekTo }: Pick<ChefListing, "weekFrom" | "weekTo">) =>
  `$${weekFrom === weekTo ? weekFrom : `${weekFrom}–${weekTo}`} a week`;
export const serviceText = (service: ChefListing["service"]) => (service === "home" ? "Cooks at your home" : "Delivers to you");
export const groceryText = (service: ChefListing["service"]) => (service === "home" ? "You buy the groceries." : "Groceries are in the price.");
