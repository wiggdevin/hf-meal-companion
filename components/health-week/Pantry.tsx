"use client";

import "@/app/jados-shop.css";
import Link from "next/link";
import { useEffect, useState } from "react";
import RecipeCarousel from "@/components/recipes-hub/RecipeCarousel";
import AverageCost from "@/components/shopping/flow/AverageCost";
import Button, { buttonClasses } from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT } from "@/lib/foods/rules-epoch";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { dayChoices } from "@/lib/recipes-hub/put-in-meal";
import { QUICK_RECIPE_MINUTES } from "@/lib/recipes-hub/quick-rotation";
import { useRecipeRuleInputs } from "@/lib/recipes/recipe-freshness";
import { worthShowing } from "@/lib/shopping/average/client";
import { readWeek } from "@/lib/shopping/week/load";
import { routineBasket } from "@/lib/shopping/week/routine";
import StoreAlert from "./StoreAlert";

type Props = { today: string; pendingSupplements?: readonly string[] };
type Scope = Props & { account: AccountHandle };
type Basket = ReturnType<typeof routineBasket>;

function Ingredients({ account, today }: Scope) {
  const [result, setResult] = useState<Basket | "error" | "review" | null>(null);
  const [version, reload] = useState(0);
  const refresh = () => { setResult(null); reload((n) => n + 1); };
  useEffect(() => {
    let live = true;
    async function load() {
      const week = await readWeek(account, today);
      if (!live || !isCurrent(account)) return;
      const parts = await week.parts(7);
      if (!live || !isCurrent(account)) return;
      const valid = week.sure && await week.holds();
      if (live && isCurrent(account)) setResult(valid ? routineBasket(parts, week) : "review");
    }
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(RECIPE_SELECTIONS_EVENT, refresh);
    void load().catch(() => { if (live && isCurrent(account)) setResult("error"); });
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener(RECIPE_SELECTIONS_EVENT, refresh);
    };
  }, [account, today, version]);

  if (!result) return <p role="status">Reading your meals for the next seven days…</p>;
  if (typeof result === "string") return <div className="flex flex-col gap-2">
    <p role="status" className="m-0 text-caption text-muted">{result === "review"
      ? "Check your targets and food rules before estimating this week’s groceries."
      : "Couldn’t check this week’s meals. Connect to the internet and try again."}</p>
    <Button onClick={refresh}>Check again</Button>
  </div>;
  const { foods, needed, average, partial } = result;
  return <div className="flex min-w-0 flex-col gap-2">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-body-md font-medium">{foods.length ? `${needed} to buy · ${foods.length - needed} at home` : "No groceries to show yet"}</h3>
      <Button size="sm" variant="quiet" onClick={refresh}>Refresh</Button>
    </div>
    <p className="m-0 text-caption text-muted">Remaining meals for one person, starting today. Check your kitchen before buying full amounts.</p>
    {partial && <p role="status" className="m-0 text-caption text-graphite">Some foods or meals need a rule check and were left out.</p>}
    {!!foods.length && <Disclosure variant="row" title="Ingredients and quantities" count={foods.length} keepMounted={false}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {foods.map((food) => <li className="flex flex-wrap justify-between gap-x-2 text-caption" key={food.key}>
          <span className="font-medium">{food.name}</span><span>{food.amount ?? "Check portion"}</span>
          {food.kitchen && <span className="basis-full text-muted">{food.kitchen}</span>}
        </li>)}
      </ul>
    </Disclosure>}
    {needed > 0 && (worthShowing(average) ? <AverageCost cost={{ waiting: false, answer: average }} />
      : <p className="m-0 text-caption text-muted">Too few published US prices to estimate the total.</p>)}
    <Link href="/shop#week" className={buttonClasses({ variant: "primary", block: true })}>Review in Shop</Link>
  </div>;
}

function Week({ account, today, pendingSupplements }: Scope) {
  const [date, choose] = useState(today);
  const rules = useRecipeRuleInputs();
  const [revision, update] = useState(0);
  return <>
    <Ingredients key={`${rules}|${revision}`} account={account} today={today} />
    <Disclosure title={`Recipes in ${QUICK_RECIPE_MINUTES} minutes or less`} keepMounted={false}>
      <p className="m-0 text-caption text-muted">Pick a day for a fresh suggestion. Open a recipe to see steps and add it to a meal.</p>
      <label className="my-2 flex items-center justify-between gap-2 text-caption">Plan for
        <select className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={date} onChange={(e) => choose(e.target.value)}>
          {dayChoices(today).map((d) => <option key={d.date} value={d.date}>{d.name}</option>)}
        </select>
      </label>
      <RecipeCarousel key={date} remaining={null} date={date} quick onPlanned={() => update((n) => n + 1)} />
      <Link className="tap inline-flex min-h-11 items-center text-caption underline" href="/foods#recipes">Browse all recipes</Link>
    </Disclosure>
    <StoreAlert account={account} today={today} pendingSupplements={pendingSupplements} />
  </>;
}

export default function Pantry({ today, pendingSupplements }: Props) {
  const [account, setAccount] = useState<AccountHandle | null>(null);
  const access = useRecipeAccess();
  useEffect(() => {
    const ready = onAccountReady(setAccount), gone = onAccountGone(() => setAccount(null));
    return () => { ready(); gone(); };
  }, []);
  return <section id="groceries" aria-label="Weekly groceries" className="flex min-w-0 flex-col gap-4">
    <h2 className="m-0 text-title">This week’s groceries</h2>
    {access.enabled && account ? <Week key={`${account.epoch}:${today}`} account={account} today={today} pendingSupplements={pendingSupplements} />
      : access.unavailable ? <Button onClick={access.retry}>Retry shopping access</Button>
        : <p role="status">{access.loading ? "Checking shopping access…" : "Shopping isn’t available for this account yet."}</p>}
  </section>;
}
