"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import Sheet from "@/components/Sheet";
import PlanWeek from "@/components/shopping/flow/PlanWeek";
import StepFoods from "@/components/shopping/flow/StepFoods";
import StepReady from "@/components/shopping/flow/StepReady";
import StepStore from "@/components/shopping/flow/StepStore";
import { useAverageCost } from "@/components/shopping/flow/useAverageCost";
import { useKrogerCart, type CartPort } from "@/components/shopping/flow/useKrogerCart";
import { usePlanWeek } from "@/components/shopping/flow/usePlanWeek";
import { useStorePrices } from "@/components/shopping/flow/useStorePrices";
import { useStoreSearch } from "@/components/shopping/flow/useStoreSearch";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { spring } from "@/lib/design/motion";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { readAverage } from "@/lib/shopping/average/client";
import type { Aisle } from "@/lib/foods/aisle";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { PlaceStore, ShoppingDraft } from "@/lib/shopping/contracts";
import { MAX_DINERS } from "@/lib/shopping/diners";
import { inNorthAmerica } from "@/lib/shopping/distance";
import { krogerBanner } from "@/lib/shopping/kroger/banners";
import { STORES_MAX, type readStorePrices, type StorePricesAsk } from "@/lib/shopping/receipt/prices-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { onFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { removeStore, saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";
import { listNote, weekFoods, type PlannedPart, type WeekFood } from "@/lib/shopping/week/foods";
import { rememberWeek } from "@/lib/shopping/week/follow";
import { keepWeek, keptWeek } from "@/lib/shopping/week/memory";
import { readWeek, WEEK_DAYS_MAX, type WeekKnown } from "@/lib/shopping/week/load";
import { PLAN_DAYS_MAX } from "@/lib/shopping/week/plan";
import type { PlanPorts } from "@/lib/shopping/week/save-plan";
import type { PlacesPort } from "@/lib/shopping/week/places";
import { stillToBuy } from "@/lib/shopping/week/rows";
import { newSaveJob, saveRunning, saveWeek, trackSave, type SaveJob, type SavePorts, type WeekPick } from "@/lib/shopping/week/save";
import { priceOf, storeKey } from "@/lib/shopping/week/store-prices";
import { pickTrip } from "@/lib/shopping/week/trip";
import { netGrams } from "@/lib/shopping/shared";
import type { ShoppingLine } from "@/lib/shopping/types";

/** Rides along here, because it stands on the same parts: the page loads this file anyway. */
export { default as WeekChanges } from "@/components/shopping/WeekChanges";
export type WeekStep = "foods" | "store" | "ready";
export type WeekFlowProps = {
  account: AccountHandle; country: string | null; today: string; start: WeekStep;
  /** The list the foods go on. Null starts a new list from `draft`. */
  periodId: string | null; draft: ShoppingDraft; lines: readonly ShoppingLine[];
  store: SavedStore | null; stores: readonly SavedStore[]; overrides?: ReadonlyMap<string, Aisle>;
  /** Foods of this list that a later week still needs. They are not to buy now, but they go to the same store. */
  later?: readonly ShoppingLine[];
  /** False while the page has not read the list of `periodId`, or not since foods went on it: nothing is saved until it has. */
  loaded?: boolean;
  /** Answers with the lines that did not move. */
  onStoreForLines: (lines: ShoppingLine[], placeId: string) => Promise<readonly ShoppingLine[]>;
  /** Reads the list again, with the marks of the food rules of this moment. Answers false when that did not work. */
  onRecheck: () => Promise<boolean>;
  /** The list to show now. */
  onSaved: (periodId: string) => void;
  onClose: () => void;
  /** True when this app is connected to Kroger. */
  kroger?: boolean;
  /** Goes to the receipts, in place of this sheet. Set when receipts can be read here: then the stores show what they cost. */
  onReceipts?: () => void;
  read?: typeof readWeek; places?: PlacesPort; ports?: SavePorts; cartPort?: CartPort; average?: typeof readAverage; prices?: typeof readStorePrices; planPorts?: PlanPorts;
};
/** One press of "Make my list". A second try sends exactly this again, so no food is saved twice or in two shapes. */
type Attempt = { rows: WeekPick[]; at: PlaceStore | null; draft: ShoppingDraft };
const TITLE: Readonly<Record<WeekStep, string>> = { foods: "This week's foods", store: "Your store", ready: "Your list is ready" };
const STEPS: readonly WeekStep[] = ["foods", "store", "ready"];
const NONE: readonly ShoppingLine[] = [];
/** What the person tapped. A tick is for the verdict it was given under: a food that is "Check" now is not ticked by a tap from before. */
type Choice = { on: boolean; verdict: string | null };
/** The stores the open foods are for, when they are for more than one: "Aldi and Costco". More than two, or two of one name, are only counted. */
function splitOver(lines: readonly ShoppingLine[], stores: readonly SavedStore[]): string | null {
  const ids = [...new Set(lines.flatMap((l) => (!l.checked && l.storePlaceId ? [l.storePlaceId] : [])))];
  const [first, second] = ids.map((id) => stores.find((s) => s.placeId === id)?.name);
  return ids.length < 2 ? null : ids.length === 2 && first && second && first !== second ? `${first} and ${second}` : `${ids.length} stores`;
}
const verdictOf = (food: Pick<WeekFood, "mark">) => food.mark?.verdict ?? null;
type Chosen = { id: string; name: string; lat: number | null; lon: number | null };

/** One sheet for the whole shop. Its steps take each other's place: nothing ever opens on top of it. */
export default function WeekFlow({ account, country, today, start, periodId, draft, lines, store, stores, overrides,
  later = NONE, loaded = true, onStoreForLines, onRecheck, onSaved, onClose, kroger = false, read = readWeek, places, ports, cartPort, average, prices, planPorts, onReceipts }: WeekFlowProps) {
  const reduce = useReducedMotion(), body = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<WeekStep>(start), [days, setDays] = useState(7), [people, setPeople] = useState(draft.people);
  const [known, setKnown] = useState<WeekKnown | null>(null), [plan, setPlan] = useState<{ days: number; parts: PlannedPart[] } | null>(null);
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<ReadonlyMap<string, Choice>>(() => new Map());
  const [wanted, setWanted] = useState<string | null>(null), [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [progress, setProgress] = useState([0, 0]), [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(store && { id: store.placeId, name: store.name, lat: store.lat, lon: store.lon });
  const [saved, setSaved] = useState<WeekPick[] | null>(null), [left, setLeft] = useState<{ rows: readonly WeekPick[]; of: number } | null>(null);
  const tried = useRef<Attempt | null>(null);
  const job = useRef<SaveJob | null>(null), mounted = useRef(true), running = useRef(false), out = useRef(false);
  /** The store that was just removed, for the screen reader, and how many removals are on their way. */
  const [gone, setGone] = useState<string | null>(null), [removing, setRemoving] = useState(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const near = useMemo(() => (store ? [store, ...stores] : stores), [store, stores]);
  const search = useStoreSearch(account.userId, country, near, places);

  /** Without the food rules there is nothing to pick, and so nothing to choose a store for. */
  const unread = () => { setFailed(true); setStep((at) => (at === "store" ? "foods" : at)); };
  const readAgain = () => { setFailed(false); setKnown(null); setPlan(null); setAttempt((n) => n + 1); };
  useEffect(() => {
    if (start !== "foods") return;
    let live = true;
    read(account, today).then((week) => { if (live) setKnown(week); }, () => { if (live) unread(); });
    return () => { live = false; };
  }, [account, attempt, read, start, today]);
  useEffect(() => {
    if (!known) return;
    let live = true;
    known.parts(days).then((parts) => { if (live) setPlan({ days, parts }); }, () => { if (live) unread(); });
    return () => { live = false; };
  }, [attempt, days, known]);
  // The sheet can stand open for hours. When the food rules change meanwhile, what was read under the old ones goes, before a tap can use it.
  const watching = start === "foods" && known !== null && !saved && !left;
  useEffect(() => {
    if (!watching || !known) return;
    let live = true;
    const again = () => { if (live && !running.current) { live = false; readAgain(); } };
    const back = () => { if (document.visibilityState === "visible") known.holds().then((ok) => { if (!ok) again(); }, () => undefined); };
    const off = onFoodRulesChanged(again);
    document.addEventListener("visibilitychange", back);
    return () => { live = false; off(); document.removeEventListener("visibilitychange", back); };
  }, [known, watching]);
  // The list goes to a service only after it was checked again: a food can be fine on this screen, and blocked by now.
  const [check, setCheck] = useState<{ state: "checking" | "done" | "failed"; n: number }>({ state: "checking", n: 0 }), recheck = useRef(onRecheck);
  useEffect(() => { recheck.current = onRecheck; });
  const checkAgain = () => setCheck((c) => ({ state: "checking", n: c.n + 1 }));
  useEffect(() => {
    if (step !== "ready") return;
    let live = true;
    const say = (state: "done" | "failed") => { if (live) setCheck((c) => ({ ...c, state })); };
    recheck.current().then((ok) => say(ok ? "done" : "failed"), () => say("failed"));
    const back = () => { if (document.visibilityState === "visible") checkAgain(); }, off = onFoodRulesChanged(checkAgain);
    document.addEventListener("visibilitychange", back);
    return () => { live = false; off(); document.removeEventListener("visibilitychange", back); };
  }, [check.n, step]);
  const trip = search.phase.kind === "map" ? pickTrip(search.phase.stores, new Set(stores.map((s) => s.placeId)), wanted ?? chosen?.id) : null;
  // The pressed button is gone after a step: the keyboard and the screen reader go on at the top of the new one.
  const title = left ? "Almost there" : TITLE[step], shown = useRef(title);
  useEffect(() => {
    if (shown.current === title) return;
    shown.current = title;
    body.current?.closest(".sheet-body")?.scrollTo?.({ top: 0 }); body.current?.focus({ preventScroll: true });
  }, [title]);
  // Inside the store step a tap can also take its own button away. Then nothing has the focus, and it comes back here.
  const place = `${search.phase.kind}:${trip?.main.id ?? ""}:${stores.length}`, was = useRef(place);
  useEffect(() => {
    if (was.current === place) return;
    was.current = place;
    if (document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, [place]);

  const listed = useMemo(() => lines.map((l) => l.name), [lines]);
  // Without the food rules nothing is offered, also when an earlier read went well.
  const foodsOf = (from: WeekKnown, parts: readonly PlannedPart[]) => weekFoods({ parts, liked: from.liked, avoid: from.avoid, pantry: from.pantry,
    listed, people, metric: from.metric, overrides });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- foodsOf reads what is listed here
  const week = useMemo(() => (known && plan && !failed ? foodsOf(known, plan.parts) : null), [failed, known, listed, overrides, plan, people]);
  // While other days are counted, the foods of the days before stand there, but nobody can tick them or go on with them.
  const counting = week !== null && plan?.days !== days;
  const all = week ? [...week.foods, ...week.more] : [];
  const isPicked = (food: WeekFood) => { const own = choice.get(food.key); return own && (!own.on || own.verdict === verdictOf(food)) ? own.on : food.ticked; };
  const picks = all.filter(isPicked), picked = new Set(picks.map((f) => f.key));
  const open = lines.filter((l) => !l.checked);

  /** `mayLocate`: only a button that says "near me" may ask the phone where it is. */
  const go = (next: WeekStep, mayLocate = false) => {
    setProblem(null); setGone(null); setStep(next);
    if (next === "store" && (search.phase.kind === "idle" || search.phase.kind === "off")) search.start(mayLocate);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the sheet opens
  useEffect(() => { if (start === "store") search.start(true); }, []);
  // What did save is on the list, also when its answer was lost: the page reads it again, so the next sheet does not offer it twice.
  const close = () => {
    // A save on its way ends first, and then the sheet closes. If something did not save, the sheet stays and says so.
    if (running.current) { out.current = true; setLeaving(true); return; }
    const made = saved ? null : job.current?.periodId; if (made) onSaved(made);
    onClose();
  };
  /** The page takes the store off the foods, as the server did. */
  const forget = ({ placeId, name }: SavedStore) => {
    setProblem(null); setGone(null); setRemoving((n) => n + 1);
    void removeStore(account, placeId).then(() => { if (mounted.current) { setFull(false); setGone(name); } },
      (c) => { if (mounted.current) setProblem(errMsg(c, "That store wasn't removed. Try again.")); })
      .finally(() => { if (mounted.current) setRemoving((n) => n - 1); });
  };
  const keep = async (at: PlaceStore) => { await saveStore(account, { placeId: at.id, name: at.name, lat: at.lat, lon: at.lon }); };
  /** One save at a time. `work` answers true when all of it was saved. */
  async function run(work: () => Promise<boolean>) {
    if (running.current) return;
    // The coach can be making the same list. What it adds is read after that, and is not saved a second time.
    if (saveRunning(account.userId)) { setProblem("Your list is still being made. Try again in a moment."); return; }
    running.current = true; setBusy(true); setProgress([0, 0]); setProblem(null); setFull(false); setGone(null);
    let done = false;
    try { done = await trackSave(account.userId, work()); } catch (cause) {
      if (mounted.current) {
        if (cause instanceof StoreRequestFailed && cause.code === "store_limit") setFull(true);
        else setProblem(errMsg(cause, "That did not save. Try again."));
      }
    }
    running.current = false;
    if (!mounted.current) return;
    setBusy(false); setLeaving(false);
    if (done && out.current) onClose();
    out.current = false;
  }
  const planner = usePlanWeek({ account, known, days, busy, run, ports: planPorts, onChanged: readAgain,
    toBuy: (from, parts) => foodsOf(from, parts).foods.filter((f) => f.why === "plan" && !f.inKitchen && !f.onList).length });
  /** The foods are saved. What was open on the list before goes to the same store, and the list is ready. */
  async function land(at: PlaceStore | null): Promise<boolean> {
    const id = job.current?.periodId ?? periodId;
    if (job.current && id && mounted.current) onSaved(id);
    // A list made new because the old one was deleted has no lines from before.
    const move = at && id === periodId ? [...open, ...later.filter((l) => !l.checked)].filter((l) => l.storePlaceId !== at.id) : [];
    const moveTo = (rows: ShoppingLine[], placeId: string) => { assertCurrent(account); return onStoreForLines(rows, placeId); };
    let missed = at && move.length ? await moveTo(move, at.id) : [];
    if (at && missed.length) {
      // The store may be gone from the account, removed on another device: keep it again, once.
      await keep(at); missed = await moveTo([...missed], at.id);
    }
    if (!mounted.current) return false;
    setChosen(at && { id: at.id, name: at.name, lat: at.lat, lon: at.lon });
    if (missed.length) { setProblem(`${missed.length} ${missed.length === 1 ? "food" : "foods"} did not move to ${at?.name}. Try again.`); return false; }
    checkAgain(); setStep("ready");
    return true;
  }
  /** The food rules, asked for once more just before the foods are saved. False when a picked food has another verdict now. */
  async function stillFine(): Promise<boolean> {
    if (!known || await known.holds()) return true;
    const next = await read(account, today), parts = await next.parts(days), now = foodsOf(next, parts);
    const verdicts = new Map([...now.foods, ...now.more].map((f) => [f.key, verdictOf(f)]));
    if (mounted.current) { setKnown(next); setPlan({ days, parts }); }
    return picks.every((f) => verdicts.get(f.key) === verdictOf(f));
  }
  /** Back to the foods, to look at them again. What did save is on the list, and is shown as that. */
  const lookAgain = () => {
    if (!mounted.current) return;
    tried.current = null; setLeft(null);
    const made = job.current?.periodId; if (made) onSaved(made);
    setStep("foods"); setProblem("Your food rules changed. Look at your foods again.");
  };
  const finish = (at: PlaceStore | null) => {
    if (start === "foods" && saved === null && (!week || counting)) return;
    if (!loaded && periodId && !running.current) { onSaved(periodId); setProblem("Your list did not load yet. Try again."); return; }
    void run(async () => {
      setProgress([job.current?.done.size ?? 0, tried.current?.rows.length ?? picks.length]);
      if (start === "foods" && saved === null && !await stillFine()) { lookAgain(); return false; }
      if (at && !stores.some((s) => s.placeId === at.id)) await keep(at);
      if (start === "foods" && saved === null) {
        const now = tried.current ??= { at, draft: { ...draft, startDate: today, endDate: addDays(today, days - 1), people },
          rows: picks.map((f): WeekPick => ({ name: f.name, note: listNote(f, known?.metric ?? false), suggested: f.ticked, identity: f.identity, sources: f.sources })) };
        const send = () => saveWeek({ account, job: job.current ??= newSaveJob(periodId), picks: now.rows, storePlaceId: now.at?.id ?? null,
          ports, draft: now.draft, onProgress: (n) => { if (mounted.current) setProgress([n, now.rows.length]); } });
        let result: Awaited<ReturnType<typeof saveWeek>>;
        try {
          result = await send();
          // The list or the store was removed on another device: make it again, once.
          if (result.block === "list_gone") { job.current = newSaveJob(null); result = await send(); }
          else if (result.block === "store_gone" && now.at) { await keep(now.at); result = await send(); }
        } catch (cause) {
          if (mounted.current) setLeft({ rows: now.rows.filter((p) => !job.current?.done.has(p.name)), of: now.rows.length });
          throw cause;
        }
        if (result.failed.length) { setLeft({ rows: result.failed, of: now.rows.length }); return false; }
        setLeft(null); setSaved(now.rows); follow(result.periodId);
      }
      return land(at);
    });
  };
  /** From here on the list follows these meals. */
  const follow = (id: string) => {
    if (plan && known) keepWeek(account, { ...rememberWeek(plan.parts, people, addDays(today, plan.days - 1), keptWeek(account, id)), periodId: id, stamp: known.stamp() });
  };
  /** Goes on with the foods that did save. */
  const leaveOut = () => {
    const now = tried.current, made = job.current;
    if (now && made?.periodId) void run(async () => { setSaved(now.rows.filter((r) => made.done.has(r.name))); setLeft(null); follow(made.periodId!); return land(now.at); });
  };

  // The page reads the list again after a save. Until it has, the new foods are counted here.
  const onPage = new Set(lines.map((l) => l.name));
  const buy = lines.filter(stillToBuy), added = (saved ?? []).filter((r) => !onPage.has(r.name)), names = [...buy, ...added].map((r) => r.name);
  const amounts = [...buy.map((l) => JSON.stringify([l.name, l.note, netGrams(l)])), ...added.map((r) => JSON.stringify([r.name, r.note, null]))].sort().join("\n");
  const held = buy.filter((l) => l.ruleMark).map((l) => l.name), clear = buy.filter((l) => !l.ruleMark).map((l) => l.name);
  const shopCountry = search.country ?? (chosen?.lat != null && chosen.lon !== null && inNorthAmerica(chosen.lat, chosen.lon) ? "US" : null);
  const spot = kroger && step === "ready" && periodId && names.length && chosen?.lat != null && chosen.lon !== null && krogerBanner(chosen.name)
    ? { periodId, lat: chosen.lat, lon: chosen.lon } : null;
  const cart = useKrogerCart(account, spot, amounts, cartPort), toCart = cart.picked.length;
  // From receipts, for the United States only. Foods that are not on the list yet have no total, so the stores are compared by their level then.
  const spotOf = chosen?.lat != null && chosen.lon !== null ? { lat: chosen.lat, lon: chosen.lon } : null, adding = start === "foods" && !saved;
  const map = step === "store" && search.phase.kind === "map" ? search.phase : null;
  // Without a country in the settings the place on the map says it. The server has the last word.
  const compare: StorePricesAsk | null = !onReceipts || !(shopCountry === "US" || (shopCountry === null && map && inNorthAmerica(map.center.lat, map.center.lon))) ? null
    : map ? { periodId: adding || !loaded || !names.length ? null : periodId, at: map.center, stores: [...new Set(map.stores.map((s) => storeKey(s.name)))].slice(0, STORES_MAX) }
    : step === "ready" && periodId && names.length && chosen && cart.phase.kind === "none" ? { periodId, at: spotOf, stores: [storeKey(chosen.name)] } : null;
  const stands = useStorePrices(account, compare, amounts, prices);
  // Averages are published for the United States only. A store with its own prices needs none.
  const cost = useAverageCost(account, step === "ready" && periodId && names.length && shopCountry === "US" && cart.phase.kind === "none"
    ? { periodId, at: spotOf } : null, amounts, average);
  const some = left !== null && left.rows.length < left.of;
  const foodsFooter = <div className="flex items-center justify-between gap-3">
    <span className="text-body font-semibold tabular-nums text-charcoal" aria-live="polite">{picks.length} {picks.length === 1 ? "food" : "foods"}</span>
    <Button variant={planner.state.kind === "proposal" ? "secondary" : "primary"} disabled={!picks.length || counting || busy} onClick={() => go("store", !search.known)}>{search.known ? "Next: your store" : "Find a store near me"}</Button>
  </div>;
  /** The foods are being read again: until then there is nothing to put on a list. */
  const waiting = start === "foods" && !saved && !week;
  const storeFooter = <div className="flex flex-col gap-1">
    {trip && <Button variant="primary" block disabled={waiting || removing > 0} status={busy ? "pending" : "idle"} onClick={() => finish(trip.main)}>
      {start === "foods" && !saved ? "Make my list" : "Shop here"}</Button>}
    <div className="flex items-center justify-between gap-2">
      {start === "foods" && !saved ? <Button variant="quiet" disabled={busy} onClick={() => go("foods")}>Back</Button> : <span />}
      {start === "foods" && !saved && <Button variant="quiet" disabled={busy || waiting} onClick={() => finish(null)}>Make it without a store</Button>}
    </div>
  </div>;

  const readyFooter = cart.phase.kind === "loading" || toCart > 0 ? <>
    <Button variant="primary" block status={cart.phase.kind === "loading" || cart.leaving ? "pending" : "idle"} onClick={() => void cart.send()}>
      {toCart > 0 ? `Add ${toCart} ${toCart === 1 ? "food" : "foods"} to my cart` : "Add to my cart"}</Button>
    <Button variant="quiet" block onClick={onClose}>I&apos;ll go to the store</Button>
  </> : <Button variant="primary" block onClick={onClose}>Start shopping</Button>;
  const leftFooter = <>
    <Button variant="primary" block status={busy ? "pending" : "idle"} onClick={() => finish(tried.current?.at ?? null)}>Try again</Button>
    {some && <Button variant="quiet" block disabled={busy} onClick={leaveOut}>Go on without them</Button>}
  </>;

  return <Sheet title={title} onClose={close}
    footer={<div className="flex flex-col gap-2">
      {(problem ?? cart.problem) && <Notice tone="error" title={problem ?? cart.problem ?? undefined} />}
      {busy && (leaving || (start === "foods" && !saved)) && <p role="status" className="m-0 text-center text-caption text-muted">
        {start === "foods" && !saved && progress[1] > 0 ? `Saving ${progress[0]} of ${progress[1]}…` : "Saving…"}{leaving && " This closes when it is saved."}</p>}
      {left ? leftFooter : step === "foods" ? foodsFooter : step === "store" ? storeFooter
        : readyFooter}
    </div>}>
    <div ref={body} className="week-flow outline-none" role="group" aria-label={title} tabIndex={-1}>
      {start === "foods" && <div className="step-bar" role="img" aria-label={`Step ${STEPS.indexOf(step) + 1} of 3`}>
        {STEPS.map((s, i) => <span key={s} data-state={i < STEPS.indexOf(step) ? "done" : s === step ? "active" : undefined} />)}</div>}
      {left ? <div className="flex flex-col gap-3">
        <Notice tone="error" title={some ? `${left.rows.length} of ${left.of} foods did not save.` : "Your foods did not save."}>
          Check your connection, then try again. Nothing is added twice.</Notice>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">{left.rows.map((r) => <li key={r.name} className="text-body text-charcoal">{r.name}</li>)}</ul>
      </div> : <motion.div key={step} initial={reduce ? false : { opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={spring("smooth", reduce)}>
        {step === "foods" && <StepFoods week={week} failed={failed} picked={picked} counting={counting} onRetry={readAgain}
          onPick={(food) => setChoice((cur) => new Map(cur).set(food.key, { on: !picked.has(food.key), verdict: verdictOf(food) }))}
          people={people} peopleMax={MAX_DINERS} onPeople={setPeople} days={days} daysMax={WEEK_DAYS_MAX} onDays={setDays}>
          {(week?.from === "plan" || planner.state.kind !== "idle" || planner.problem) && !failed && <PlanWeek view={planner} days={Math.min(days, PLAN_DAYS_MAX)} off={!week || counting} />}
        </StepFoods>}
        {step === "store" && <StepStore phase={search.phase} trip={trip} saved={stores} country={shopCountry} area={search.area} full={full} split={splitOver([...lines, ...later], stores)}
          newFoods={start === "foods" && !saved} askCountry={!country} onRetry={() => search.start(false)}
          onPick={(id) => { setWanted(id); setFull(false); setProblem(null); setGone(null); }} onForget={forget} gone={gone} busy={busy}
          onLocate={search.locate} onFind={search.find} onAsk={search.ask}
          prices={compare ? stands : undefined} onReceipt={adding || busy ? null : onReceipts} />}
        {step === "ready" && <StepReady count={names.length} country={shopCountry} store={chosen} check={check.state} text={clear.join("\n")} held={held}
          onCheck={checkAgain} cart={cart} cost={cost.answer && stands.waiting ? { waiting: true, answer: null } : cost} here={chosen && priceOf(stands.prices, chosen)} onChangeStore={() => go("store", !chosen)} />}
      </motion.div>}
    </div>
  </Sheet>;
}
