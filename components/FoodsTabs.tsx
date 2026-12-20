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

type FoodsTab = "eats" | "avoids";
const PANEL_ID = "panel-foods";
const TABS: { value: FoodsTab; label: string }[] = [{ value: "eats", label: "Favorites" }, { value: "avoids", label: "Avoids" }];
export const tabForHash = (hash: string): FoodsTab | null =>
  hash === "#recipes" || hash === "#eats" || hash === "#discover-recipes" ? "eats" : hash === "#avoids" ? "avoids" : null;

export default function FoodsTabs() {
  const [tab, setTab] = useState<FoodsTab>("eats"), [hashSerial, setHashSerial] = useState(0);
  const recipeAccess = useRecipeAccess(), router = useRouter();
  useEffect(() => onAccountReady((h) => { void backfillFoodPrefs(h, loadStore().foods).catch(() => undefined); }), []);
  useEffect(() => {
    const follow = () => {
      if (window.location.hash === "#shopping") { router.replace(`/shop${window.location.search}`); return; }
      const next = foodSearchIn(window.location.search) ? "eats" : tabForHash(window.location.hash);
      if (next) setTab(next);
    };
    const onHash = () => { follow(); setHashSerial((n) => n + 1); };
    follow(); window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [router]);
  useEffect(() => {
    if (tabForHash(window.location.hash) !== tab) return;
    const id = window.location.hash.slice(1); if (id) document.getElementById(id)?.scrollIntoView();
  }, [tab, hashSerial]);

  return <>
    <FoodSearchWatcher onSearch={() => setTab("eats")} />
    <PageTitle title="Foods" trailing={<HeaderAvatar />} />
    <div className="flex"><Segmented label="Foods" options={TABS} value={tab} panel={PANEL_ID}
      onChange={(next) => { setTab(next); try { window.history.replaceState(null, "", `#${next}`); } catch {} }} /></div>
    <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)} className="flex flex-col gap-4">
      {tab === "eats" ? <EatsView recipeAccess={recipeAccess} /> : <AvoidsView />}
    </div>
  </>;
}
