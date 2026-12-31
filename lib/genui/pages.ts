import type { UiPage } from "@/lib/coach/ui-blocks";

/** Where the page names of a generated screen lead, in the app's own words. */
export const PAGE_LINKS: Record<UiPage, { href: string; label: string }> = {
  today: { href: "/", label: "Open today" },
  week: { href: "/week", label: "Open your week" },
  shop: { href: "/shop", label: "Open your shopping list" },
  train: { href: "/train", label: "Open your training" },
  foods: { href: "/foods", label: "Open your foods" },
  avoids: { href: "/foods#avoids", label: "Open your avoids" },
  settings: { href: "/settings", label: "Open your settings" },
};
