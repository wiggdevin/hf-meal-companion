"use client";

import { onAccountReady } from "@/lib/device/account";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AvoidsView from "@/components/AvoidsView";
import EatsView from "@/components/EatsView";
import HeaderAvatar from "@/components/HeaderAvatar";
import Segmented, { tabId } from "@/components/Segmented";
import PageTitle from "@/components/ui/PageTitle";
import FoodSearchWatcher from "@/components/foods/FoodSearchWatcher";
import { backfillFoodPrefs } from "@/lib/foods/prefs-client";
import { foodSearchIn } from "@/lib/foods/search-link";
import { loadStore } from "@/lib/store";
import { useRecipeAccess } from "@/lib/recipe-access-client";

/**
 * Foods, in two halves. One control switches the whole page: Eats is what the user can eat,
 * Avoids is what the user cannot. Before this, every rule sat under both states of a toggle that only
 * filtered their own list, so the avoid rules and the protein swaps read twice (2026-09-16).
 *
 * Shopping was the third tab; it is the Shop page now, and `#shopping` (a saved link, or a typed
 * hash while Foods is open) forwards there.
 *
 * The tab is kept in the URL hash (`#eats`, `#avoids`, written with `replaceState`, so
 * it adds no history entry and fires no `hashchange`). `#recipes` also resolves, because three
 * places link to it: the favorites strip, the log sheet, and the old `/recipes` route. A hash link from a page that is
 * already `/foods` is a same-document navigation, so nothing remounts and the browser will not
 * scroll to a section that the Avoids tab is not rendering. Hence: read the hash, switch to the
 * tab that owns it, and scroll once that tab's panel is on screen.
 */

const PANEL_ID = "panel-foods";

type FoodsTab = "eats" | "avoids";

const TABS: { value: FoodsTab; label: string }[] = [
  { value: "eats", label: "Favorites" },
  { value: "avoids", label: "Avoids" },
];

/** Which tab owns a hash target, or `null` to leave the tab where the user put it. */
export function tabForHash(hash: string): FoodsTab | null {
  if (hash === "#recipes" || hash === "#eats" || hash === "#discover-recipes") return "eats";
  return hash === "#avoids" ? "avoids" : null;
}

export default function FoodsTabs() {
  const [tab, setTab] = useState<FoodsTab>("eats");
  const recipeAccess = useRecipeAccess();
  const router = useRouter();
  const [hashSerial, setHashSerial] = useState(0);

  /**
   * The one-shot backfill for a device whose foods pre-date the op (the 2026-09-11 legacy rows and
   * everything added since). 20 foods a mount, so a 53-food store is caught up in three visits;
   * once every food is in the ref cache the run makes no network call at all.
   */
  useEffect(() => {
    // Runs for each account that becomes ready (never throws while unbound; re-runs on a switch).
    return onAccountReady((h) => {
      void backfillFoodPrefs(h, loadStore().foods).catch(() => undefined);
    });
  }, []);

  const choose = (next: FoodsTab) => {
    setTab(next);
    try { window.history.replaceState(null, "", `#${next}`); } catch { /* the tab still switches */ }
  };

  useEffect(() => {
    const follow = () => {
      if (window.location.hash === "#shopping") { router.replace(`/shop${window.location.search}`); return; }
      // A food search opens over Favorites (EatsFoods), whatever section the address also names.
      const next = foodSearchIn(window.location.search) ? "eats" : tabForHash(window.location.hash);
      if (next) setTab(next);
    };
    const onHashChange = () => { follow(); setHashSerial((n) => n + 1); };
    follow();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [router]);

  // Separate from the effect above: the section only exists once the tab that owns it has
  // rendered, so the scroll waits for the panel, not for the hash.
  useEffect(() => {
    if (tabForHash(window.location.hash) !== tab) return;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [tab, hashSerial]);

  return (
    <>
      <FoodSearchWatcher onSearch={() => setTab("eats")} />
      <PageTitle title="Foods" trailing={<HeaderAvatar />} />
      <div className="flex">
        <Segmented label="Foods" options={TABS} value={tab} onChange={choose} panel={PANEL_ID} />
      </div>
      <div
        role="tabpanel"
        id={PANEL_ID}
        aria-labelledby={tabId(tab)}
        className="flex flex-col gap-4"
      >
        {tab === "eats" ? <EatsView recipeAccess={recipeAccess} /> : <AvoidsView />}
      </div>
    </>
  );
}
