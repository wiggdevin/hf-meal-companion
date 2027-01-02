"use client";

import "@/app/jados-shop.css";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import MealPreparation from "@/components/health-week/MealPreparation";
import Button, { buttonClasses } from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT } from "@/lib/foods/rules-epoch";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { dayChoices } from "@/lib/recipes-hub/put-in-meal";
import { QUICK_RECIPE_MINUTES } from "@/lib/recipes-hub/quick-rotation";
import { useRecipeRuleInputs } from "@/lib/recipes/recipe-freshness";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { PlannedPart } from "@/lib/shopping/week/foods";
import { readWeek } from "@/lib/shopping/week/load";
import { keepPrices, pricedBasket, readQuotes } from "@/lib/shopping/week/personal-prices";
import { quickMeals } from "@/lib/shopping/week/quick-meals";
import { routineBasket } from "@/lib/shopping/week/routine";
import StoreAlert, { ScheduledPickup, type StoreAlertProps } from "./StoreAlert";

/** Loaded only on /routine when opened, keeping /shop's client bundle lean. */
const RecipeCarousel = dynamic(() => import("@/components/recipes-hub/RecipeCarousel"), { ssr: false });

type Props = {
  inShop?: boolean;
  today: string;
  pendingSupplements?: readonly string[];
  store?: SavedStore | null;
  stores?: readonly SavedStore[];
  onArrive?: StoreAlertProps["onArrive"];
  onSaveStore?: StoreAlertProps["onSaveStore"];
  onClearedParts?: (parts: readonly PlannedPart[]) => void;
};
type Scope = Props & { account: AccountHandle; catalog: boolean };
type Basket = ReturnType<typeof routineBasket>;
const usd = (cents: number) => "$" + (cents / 100).toFixed(2);

function BasketCost({ account, result, pickups = [] }: { account: AccountHandle; result: Basket; pickups?: readonly string[] }) {
  const [quotes, setQuotes] = useState(() => readQuotes(account));
  const [message, say] = useState("");
  const { lines, subtotal, missing, myCount } = pricedBasket(result.foods.filter((f) => !f.inKitchen), quotes, pickups);
  const needed = lines.map((l) => l.food);
  const { average } = result;
  const priced = needed.length - missing;
  return <div className="week-cart min-w-0 break-words">
    <strong className="text-body-md text-charcoal">{!priced ? "Add prices for an estimate" :
      `${missing || result.partial ? "Priced subtotal" : "Estimated groceries"} · ${usd(subtotal)}`}</strong>
    <Disclosure title="Add or edit prices" variant="row" size="sm" keepMounted={false}>
      <p className="m-0 text-caption text-muted">{priced} of {needed.length} {pickups.length ? "items" : "foods"} priced in USD · {myCount} from you
      {missing > 0 && `. Missing prices for ${lines.filter((l) => l.cents === null).map((l) => l.food.pickup ? "private pickup" : l.food.name).join(", ")}.`}</p>
      <p className="text-caption text-muted">Enter the total you expect to pay for each listed amount. Leave blank to use any available US average. Personal prices apply to this account on this device for 30 days while the amount stays the same.</p>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!isCurrent(account)) return;
        const update = keepPrices(account, needed, new FormData(e.currentTarget));
        if (update === "saved") setQuotes(readQuotes(account));
        say(update === "saved" ? "Prices saved on this device." : update === "invalid" ?
          "Enter a nonnegative dollar amount with up to two decimal places." : "Couldn’t save prices on this device.");
      }}>
        {lines.map(({ food, personal, average: estimate, assumed }, i) => <label className="my-2 block text-caption" key={food.key}>
          {food.name} · {food.amount ?? "Check quantity"}{estimate !== null && ` · US ${usd(estimate)}${assumed ? " (size estimated)" : ""}`}
          {food.amount && <input className="block min-h-11 w-full rounded-xl border border-hairline bg-surface px-3 text-body" type="text" inputMode="decimal" name={"price-" + i} placeholder="Total in USD" maxLength={8}
            onChange={() => say("")} defaultValue={personal !== undefined ? (personal / 100).toFixed(2) : ""} />}
        </label>)}
        <Button block type="submit">Save my prices</Button>
        <span role="status" className="text-caption">{message}</span>
      </form>
    </Disclosure>
    {priced > myCount && <Disclosure variant="row" size="sm" title="About this estimate">
      <p className="text-caption text-muted">US averages before tax, read {average.readOn}. {average.month && `Bureau of Labor Statistics through ${average.month}. `}{average.produceYear && `USDA produce prices from ${average.produceYear}. `}Your store may differ. BLS.gov cannot vouch for analyses derived from these figures.</p>
      {lines.some((l) => l.assumed) && <p className="text-caption">Counted as one unit, pack or pound because the size is unclear: {lines.filter((l) => l.assumed).map((l) => l.food.name).join(", ")}.</p>}
    </Disclosure>}
  </div>;
}

function Cooking({ result, today }: { result: Basket; today: string }) {
  const dishes = quickMeals(result.cleared);
  const dates = dayChoices(today).filter((d) => dishes.some((m) => m.date === d.date));
  const [wanted, choose] = useState("");
  const selected = dates.find((d) => d.date === wanted) ?? dates[0];
  if (!selected) return null;
  return <Disclosure title="Quick ways to cook your meals" keepMounted={false}>
    <label className="block text-caption">Meals with prep ideas
      <select value={selected.date} onChange={(e) => choose(e.target.value)}>
        {dates.map((d) => <option key={d.date} value={d.date}>{d.name}</option>)}
      </select>
    </label>
    {dishes.filter((m) => m.date === selected.date).map((m) => <article key={m.mealKey} className="rw-note">
      <h3 className="m-0 text-body-md font-medium">{m.slot} portions</h3>
      <MealPreparation meal={m} />
    </article>)}
    <Link href={"/?d=" + selected.date} className={buttonClasses({ block: true })}>See that day’s plan</Link>
  </Disclosure>;
}

function Ingredients({
  account, today, catalog, pendingSupplements, inShop, onClearedParts, extraOptions,
}: Scope & { extraOptions?: ReactNode }) {
  const [result, setResult] = useState<Basket | "error" | "review" | null>(null);
  const [version, reload] = useState(0);
  const clearedRef = useRef(onClearedParts);
  useEffect(() => { clearedRef.current = onClearedParts; });
  const refresh = () => { setResult(null); reload((n) => n + 1); };
  useEffect(() => {
    let live = true;
    async function load() {
      const week = await (catalog ? readWeek(account, today) : readWeek(account, today, "today-only"));
      if (!live || !isCurrent(account)) return;
      const parts = await week.parts(7);
      if (!live || !isCurrent(account)) return;
      const valid = week.sure && await week.holds();
      if (!live || !isCurrent(account)) return;
      if (valid) {
        const basket = routineBasket(parts, week);
        setResult(basket);
        clearedRef.current?.(basket.cleared);
      } else {
        setResult("review");
        clearedRef.current?.([]);
      }
    }
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(RECIPE_SELECTIONS_EVENT, refresh);
    let timer: number | undefined;
    const updated = () => { window.clearTimeout(timer); timer = window.setTimeout(refresh, 150); };
    window.addEventListener("jados:meals-updated", updated);
    window.addEventListener("shopping-changed", updated);
    void load().catch(() => { if (live && isCurrent(account)) { setResult("error"); clearedRef.current?.([]); } });
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener(RECIPE_SELECTIONS_EVENT, refresh);
      window.clearTimeout(timer);
      window.removeEventListener("jados:meals-updated", updated);
      window.removeEventListener("shopping-changed", updated);
    };
  }, [account, today, catalog, version]);

  if (!result) return <p role="status" className="m-0 text-caption text-muted">Reading your meals for the next seven days…</p>;
  if (typeof result === "string") return <div className="flex flex-col gap-2">
    <p role="status" className="m-0 text-caption text-muted">{result === "review"
      ? "Check your targets and food rules before estimating this week’s groceries."
      : "Couldn’t check this week’s meals. Connect to the internet and try again."}</p>
    <Button onClick={refresh}>Check again</Button>
  </div>;
  const { foods, needed, partial } = result;
  const cost = (needed > 0 || !!pendingSupplements?.length) &&
    <BasketCost account={account} result={result} pickups={pendingSupplements} />;
  const breakdown = <>
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-body-md font-medium">{foods.length ? `${needed} to buy · ${foods.length - needed} at home` : "No groceries to show yet"}</h3>
      <Button size="sm" variant="quiet" onClick={refresh}>Refresh</Button>
    </div>
    <p className="m-0 text-caption text-muted">Remaining meals for one person, starting today. Check your kitchen before buying full amounts.</p>
    {!catalog && <p className="m-0 text-caption text-muted">Using your daily meals only. Shared recipes, the saved kitchen and shopping lists aren’t enabled.</p>}
    {!!foods.length && <Disclosure variant="row" title="Ingredients and quantities" count={foods.length} keepMounted={false}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {foods.map((food) => <li className="flex flex-wrap justify-between gap-x-2 text-caption" key={food.key}>
          <span className="font-medium">{food.name}</span><span>{food.amount ?? "Check portion"}</span>
          {food.kitchen && <span className="basis-full text-muted">{food.kitchen}</span>}
        </li>)}
      </ul>
    </Disclosure>}
    <Cooking result={result} today={today} />
  </>;
  if (inShop) {
    return <div className="flex min-w-0 flex-col gap-2">
      {cost || <p className="m-0 text-caption text-muted">No planned groceries to estimate yet.</p>}
      {partial && <p role="status" className="m-0 text-caption text-graphite">Some foods or meals need a rule check and were left out.</p>}
      <Disclosure variant="row" size="sm" title="Customize & weekly options" keepMounted={false}>
        <div className="flex flex-col gap-3">
          {breakdown}
          {extraOptions}
        </div>
      </Disclosure>
    </div>;
  }
  return <div className="flex min-w-0 flex-col gap-2">
    {breakdown}
    {partial && <p role="status" className="m-0 text-caption text-graphite">Some foods or meals need a rule check and were left out.</p>}
    {cost}
    {catalog && <Link href="/shop#week" className={buttonClasses({ variant: "primary", block: true })}>Review in Shop</Link>}
  </div>;
}

function Week({ account, today, pendingSupplements, catalog, inShop, store, stores, onArrive, onSaveStore, onClearedParts }: Scope) {
  const [date, choose] = useState(today);
  const rules = useRecipeRuleInputs();
  const [revision, update] = useState(0);
  if (inShop) {
    return <>
      <Ingredients
        key={`${rules}|${revision}`}
        account={account}
        today={today}
        catalog={catalog}
        inShop
        pendingSupplements={pendingSupplements}
        onClearedParts={onClearedParts}
        extraOptions={<ScheduledPickup account={account} today={today} inline />}
      />
      {catalog && (
        <StoreAlert
          account={account}
          today={today}
          pendingSupplements={pendingSupplements}
          inShop
          store={store}
          stores={stores}
          onArrive={onArrive}
          onSaveStore={onSaveStore}
        />
      )}
    </>;
  }
  return <>
    <Ingredients key={`${rules}|${revision}`} account={account} today={today} catalog={catalog} inShop={false} pendingSupplements={pendingSupplements} />
    {catalog && <Disclosure title={`Recipes in ${QUICK_RECIPE_MINUTES} minutes or less`} keepMounted={false}>
      <p className="m-0 text-caption text-muted">Pick a day for a fresh suggestion. Open a recipe to see steps and add it to a meal.</p>
      <label className="my-2 flex items-center justify-between gap-2 text-caption">Plan for
        <select className="min-h-11 rounded-xl border border-hairline bg-surface px-3" value={date} onChange={(e) => choose(e.target.value)}>
          {dayChoices(today).map((d) => <option key={d.date} value={d.date}>{d.name}</option>)}
        </select>
      </label>
      <RecipeCarousel key={date} remaining={null} date={date} quick onPlanned={() => update((n) => n + 1)} />
      <Link className="tap inline-flex min-h-11 items-center text-caption underline" href="/foods#recipes">Browse all recipes</Link>
    </Disclosure>}
    {!!pendingSupplements?.length && <p className="m-0 text-caption">
      <Link href="/routine#supplements" className="inline-flex min-h-11 items-center underline">Private pickup list</Link> · {pendingSupplements.join(", ")}.
      These are private. Enter package prices above to include them in the subtotal.
    </p>}
    {catalog && <StoreAlert account={account} today={today} pendingSupplements={pendingSupplements} />}
    <ScheduledPickup account={account} today={today} />
  </>;
}

export default function Pantry({ today, pendingSupplements, inShop, store, stores, onArrive, onSaveStore, onClearedParts }: Props) {
  const [account, setAccount] = useState<AccountHandle | null>(null);
  const access = useRecipeAccess();
  useEffect(() => {
    const ready = onAccountReady(setAccount), gone = onAccountGone(() => setAccount(null));
    return () => { ready(); gone(); };
  }, []);
  return <section id="groceries" aria-label="Weekly groceries" className="flex min-w-0 flex-col gap-3">
    {!inShop && <h2 className="m-0 text-title">This week’s groceries</h2>}
    {access.unavailable ? <Button onClick={access.retry}>Retry shopping access</Button>
      : access.loading || !account ? <p role="status" className="m-0 text-caption text-muted">Checking shopping access…</p>
        : <Week
          key={`${account.epoch}:${today}:${access.enabled}`}
          account={account}
          today={today}
          catalog={access.enabled}
          inShop={inShop}
          pendingSupplements={pendingSupplements}
          store={store}
          stores={stores}
          onArrive={onArrive}
          onSaveStore={onSaveStore}
          onClearedParts={onClearedParts}
        />}
  </section>;
}
