"use client";

import { onAccountReady } from "@/lib/device/account";
import { useEffect, useState } from "react";
import AvoidsView from "@/components/AvoidsView";
import EatsView from "@/components/EatsView";
import ShoppingRoot from "@/components/ShoppingRoot";
import Segmented, { tabId } from "@/components/Segmented";
import PageTitle from "@/components/ui/PageTitle";
import { backfillFoodPrefs } from "@/lib/foods/prefs-client";
import { loadStore } from "@/lib/store";
import { useRecipeAccess } from "@/lib/recipe-access-client";

/**
 * The Foods tab, in two halves. One control switches the whole page: Eats is what the user can eat,
 * Avoids is what the user cannot. Before this, every rule sat under both states of a toggle that only
 * filtered their own list, so the avoid rules and the protein swaps read twice (2026-09-16).
 *
 * The tab is kept in the URL hash (`#eats`, `#avoids`, `#shopping`, written with `replaceState`, so
 * it adds no history entry and fires no `hashchange`). `#recipes` also resolves, because three
 * places link to it: the favorites strip, the log sheet, and the old `/recipes` route. A hash link from a page that is
 * already `/foods` is a same-document navigation, so nothing remounts and the browser will not
 * scroll to a section that the Avoids tab is not rendering. Hence: read the hash, switch to the
 * tab that owns it, and scroll once that tab's panel is on screen.
 */

const PANEL_ID = "panel-foods";

type FoodsTab = "eats" | "avoids" | "shopping";

const TABS: { value: FoodsTab; label: string }[] = [
  { value: "eats", label: "Favorites" },
  { value: "avoids", label: "Avoids" },
  { value: "shopping", label: "Shopping" },
];

/** Which tab owns a hash target, or `null` to leave the tab where the user put it. */
export function tabForHash(hash: string): FoodsTab | null {
  if (hash === "#recipes" || hash === "#eats" || hash === "#discover-recipes") return "eats";
  if (hash === "#shopping") return "shopping";
  return hash === "#avoids" ? "avoids" : null;
}

export default function FoodsTabs() {
  const [tab, setTab] = useState<FoodsTab>("eats");
  const recipeAccess = useRecipeAccess();
  const shopping = recipeAccess.enabled;
  const awaitingAccess = tab === "shopping" && !shopping && recipeAccess.loading;
  const activeTab = tab === "shopping" && !shopping && !awaitingAccess ? "eats" : tab;
  const [hashSerial, setHashSerial] = useState(0);
  const [shoppingVisited, setShoppingVisited] = useState(false);
  const [accountEpoch, setAccountEpoch] = useState(0);
  if (activeTab === "shopping" && shopping && !shoppingVisited) setShoppingVisited(true);
  // Once visited, ShoppingRoot survives transient access flicker (a failed re-check, a retry, a
  // reload in flight); it unmounts only on a definitive "off" answer or an account switch (key).
  const mountShopping = shoppingVisited && (shopping || recipeAccess.loading || recipeAccess.unavailable);

  useEffect(() => onAccountReady((a) => setAccountEpoch(a.epoch)), []);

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
      const next = tabForHash(window.location.hash);
      if (next) setTab(next);
    };
    const onHashChange = () => { follow(); setHashSerial((n) => n + 1); };
    follow();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Separate from the effect above: the section only exists once the tab that owns it has
  // rendered, so the scroll waits for the panel, not for the hash.
  useEffect(() => {
    if (tabForHash(window.location.hash) !== activeTab) return;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [activeTab, hashSerial]);

  return (
    <>
      <PageTitle title="Foods" />
      <div className="flex">
        <Segmented label="Foods" options={shopping || awaitingAccess ? TABS : [
          { value: "eats", label: "Favorites" }, { value: "avoids", label: "Avoids" },
        ]}
          value={activeTab} onChange={choose} panel={PANEL_ID} />
      </div>
      <div
        role="tabpanel"
        id={PANEL_ID}
        aria-labelledby={tabId(activeTab)}
        className="flex flex-col gap-5"
      >
        {awaitingAccess ? null
          : activeTab === "eats" ? <EatsView recipeAccess={recipeAccess} />
          : activeTab === "avoids" ? <AvoidsView /> : null}
        {/* Kept mounted once visited so the open list, sub-tab and Undo toast survive a tab switch. */}
        {mountShopping ? (
          <div hidden={activeTab !== "shopping"} className="flex flex-col gap-5"><ShoppingRoot key={accountEpoch} /></div>
        ) : null}
      </div>
    </>
  );
}
