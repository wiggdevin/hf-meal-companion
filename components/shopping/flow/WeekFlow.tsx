"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import Sheet from "@/components/Sheet";
import StepFoods from "@/components/shopping/flow/StepFoods";
import StepReady from "@/components/shopping/flow/StepReady";
import StepStore from "@/components/shopping/flow/StepStore";
import { useStoreSearch } from "@/components/shopping/flow/useStoreSearch";
import { errMsg } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { spring } from "@/lib/design/motion";
import type { AccountHandle } from "@/lib/device/account";
import type { Aisle } from "@/lib/foods/aisle";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { PlaceStore, ShoppingDraft } from "@/lib/shopping/contracts";
import { MAX_DINERS } from "@/lib/shopping/diners";
import { inNorthAmerica } from "@/lib/shopping/distance";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { removeStore, saveStore, StoreRequestFailed } from "@/lib/shopping/stores-client";
import { weekFoods, weekNote, type PlannedPart, type WeekFood } from "@/lib/shopping/week/foods";
import { readWeek, WEEK_DAYS_MAX, type WeekKnown } from "@/lib/shopping/week/load";
import type { PlacesPort } from "@/lib/shopping/week/places";
import { newSaveJob, saveWeek, trackSave, type SaveJob, type SavePorts, type WeekPick } from "@/lib/shopping/week/save";
import { pickTrip } from "@/lib/shopping/week/trip";
import type { ShoppingLine } from "@/lib/shopping/types";

export type WeekStep = "foods" | "store" | "ready";
export type WeekFlowProps = {
  account: AccountHandle; country: string | null; today: string; start: WeekStep;
  /** The list the foods go on. Null starts a new list from `draft`. */
  periodId: string | null; draft: ShoppingDraft; lines: readonly ShoppingLine[];
  store: SavedStore | null; stores: readonly SavedStore[]; overrides?: ReadonlyMap<string, Aisle>;
  /** Foods of this list that only a later week needs. They are not shown, but they go to the same store. */
  later?: readonly ShoppingLine[];
  /** False while the page has not read the list of `periodId`, or not since foods went on it: nothing is saved until it has. */
  loaded?: boolean;
  /** Answers with the lines that did not move. */
  onStoreForLines: (lines: ShoppingLine[], placeId: string) => Promise<readonly ShoppingLine[]>;
  /** The list to show now. */
  onSaved: (periodId: string) => void;
  onClose: () => void;
  read?: typeof readWeek; places?: PlacesPort; ports?: SavePorts;
};
/** One press of "Make my list". A second try sends exactly this again, so no food is saved twice or in two shapes. */
type Attempt = { rows: WeekPick[]; at: PlaceStore | null; draft: ShoppingDraft };
const TITLE: Readonly<Record<WeekStep, string>> = { foods: "This week's foods", store: "Your store", ready: "Your list is ready" };
const STEPS: readonly WeekStep[] = ["foods", "store", "ready"];
const NONE: readonly ShoppingLine[] = [];
type Chosen = { id: string; name: string; lat: number | null; lon: number | null };

/** One sheet for the whole shop. Its steps take each other's place: nothing ever opens on top of it. */
export default function WeekFlow({ account, country, today, start, periodId, draft, lines, store, stores, overrides,
  later = NONE, loaded = true, onStoreForLines, onSaved, onClose, read = readWeek, places, ports }: WeekFlowProps) {
  const reduce = useReducedMotion(), body = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<WeekStep>(start), [days, setDays] = useState(7), [people, setPeople] = useState(draft.people);
  const [known, setKnown] = useState<WeekKnown | null>(null), [parts, setParts] = useState<PlannedPart[] | null>(null);
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [wanted, setWanted] = useState<string | null>(null), [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [progress, setProgress] = useState([0, 0]), [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(store && { id: store.placeId, name: store.name, lat: store.lat, lon: store.lon });
  const [saved, setSaved] = useState<WeekPick[] | null>(null), [left, setLeft] = useState<{ rows: readonly WeekPick[]; of: number } | null>(null);
  const tried = useRef<Attempt | null>(null);
  const job = useRef<SaveJob | null>(null), mounted = useRef(true), running = useRef(false), out = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const near = useMemo(() => (store ? [store, ...stores] : stores), [store, stores]);
  const search = useStoreSearch(account.userId, country, near, places);

  useEffect(() => {
    if (start !== "foods") return;
    let live = true;
    read(account, today).then((week) => { if (live) setKnown(week); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [account, attempt, read, start, today]);
  useEffect(() => {
    if (!known) return;
    let live = true;
    known.parts(days).then((rows) => { if (live) setParts(rows); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt, days, known]);
  const trip = search.phase.kind === "map" ? pickTrip(search.phase.stores, new Set(stores.map((s) => s.placeId)), wanted ?? chosen?.id) : null;
  // The pressed button is gone after a step: the keyboard and the screen reader go on at the top of the new one.
  const title = left ? "Almost there" : TITLE[step], shown = useRef(title);
  useEffect(() => {
    if (shown.current === title) return;
    shown.current = title;
    body.current?.closest(".sheet-body")?.scrollTo?.({ top: 0 }); body.current?.focus({ preventScroll: true });
  }, [title]);
  // Inside the store step a tap can also take its own button away. Then nothing has the focus, and it comes back here.
  const place = `${search.phase.kind}:${trip?.main.id ?? ""}`, was = useRef(place);
  useEffect(() => {
    if (was.current === place) return;
    was.current = place;
    if (document.activeElement === document.body) body.current?.focus({ preventScroll: true });
  }, [place]);

  const listed = useMemo(() => lines.map((l) => l.name), [lines]);
  // Without the food rules nothing is offered, also when an earlier read went well.
  const week = useMemo(() => (known && parts && !failed ? weekFoods({ parts, liked: known.liked, avoid: known.avoid, pantry: known.pantry,
    listed, people, metric: known.metric, overrides }) : null), [failed, known, listed, overrides, parts, people]);
  const all = week ? [...week.foods, ...week.more] : [];
  const isPicked = (food: WeekFood) => choice.get(food.key) ?? food.ticked;
  const picks = all.filter(isPicked), picked = new Set(picks.map((f) => f.key));
  const open = lines.filter((l) => !l.checked);

  /** `mayLocate`: only a button that says "near me" may ask the phone where it is. */
  const go = (next: WeekStep, mayLocate = false) => {
    setProblem(null); setStep(next);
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
  const forget = (placeId: string) => void removeStore(account, placeId).then(() => { if (mounted.current) setFull(false); },
    (c) => { if (mounted.current) setProblem(errMsg(c, "That store wasn't removed. Try again.")); });

  const keep = async (at: PlaceStore) => { await saveStore(account, { placeId: at.id, name: at.name, lat: at.lat, lon: at.lon }); };
  /** One save at a time. `work` answers true when all of it was saved. */
  async function run(work: () => Promise<boolean>) {
    if (running.current) return;
    running.current = true; setBusy(true); setProblem(null); setFull(false);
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
  /** The foods are saved. What was open on the list before goes to the same store, and the list is ready. */
  async function land(at: PlaceStore | null): Promise<boolean> {
    const id = job.current?.periodId ?? periodId;
    if (job.current && id && mounted.current) onSaved(id);
    // A list made new because the old one was deleted has no lines from before.
    const move = at && id === periodId ? [...open, ...later.filter((l) => !l.checked)].filter((l) => l.storePlaceId !== at.id) : [];
    let missed = at && move.length ? await onStoreForLines(move, at.id) : [];
    if (at && missed.length) {
      // The store may be gone from the account, removed on another device: keep it again, once.
      await keep(at); missed = await onStoreForLines([...missed], at.id);
    }
    if (!mounted.current) return false;
    setChosen(at && { id: at.id, name: at.name, lat: at.lat, lon: at.lon });
    if (missed.length) { setProblem(`${missed.length} ${missed.length === 1 ? "food" : "foods"} did not move to ${at?.name}. Try again.`); return false; }
    setStep("ready");
    return true;
  }
  const finish = (at: PlaceStore | null) => {
    if (!loaded && periodId && !running.current) { onSaved(periodId); setProblem("Your list did not load yet. Try again."); return; }
    void run(async () => {
      setProgress([job.current?.done.size ?? 0, tried.current?.rows.length ?? picks.length]);
      if (at && !stores.some((s) => s.placeId === at.id)) await keep(at);
      if (start === "foods" && saved === null) {
        const now = tried.current ??= { at, draft: { ...draft, startDate: today, endDate: addDays(today, days - 1), people },
          rows: picks.map((f): WeekPick => ({ name: f.name, note: weekNote(f), suggested: f.ticked })) };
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
        setLeft(null); setSaved(now.rows);
      }
      return land(at);
    });
  };
  /** Goes on with the foods that did save. */
  const leaveOut = () => {
    const now = tried.current, made = job.current;
    if (now && made?.periodId) void run(async () => { setSaved(now.rows.filter((r) => made.done.has(r.name))); setLeft(null); return land(now.at); });
  };

  // The page reads the list again after a save. Until it has, the new foods are counted here.
  const onPage = new Set(lines.map((l) => l.name));
  const names = [...open.map((l) => l.name), ...(saved ?? []).map((r) => r.name).filter((n) => !onPage.has(n))];
  const shopCountry = search.country ?? (chosen?.lat != null && chosen.lon !== null && inNorthAmerica(chosen.lat, chosen.lon) ? "US" : null);
  const some = left !== null && left.rows.length < left.of;
  const foodsFooter = <div className="flex items-center justify-between gap-3">
    <span className="text-body font-semibold tabular-nums text-charcoal" aria-live="polite">{picks.length} {picks.length === 1 ? "food" : "foods"}</span>
    <Button variant="primary" disabled={!picks.length} onClick={() => go("store", !search.known)}>{search.known ? "Next: your store" : "Find a store near me"}</Button>
  </div>;
  const storeFooter = <div className="flex flex-col gap-1">
    {trip && <Button variant="primary" block status={busy ? "pending" : "idle"} onClick={() => finish(trip.main)}>
      {start === "foods" && !saved ? "Make my list" : "Shop here"}</Button>}
    <div className="flex items-center justify-between gap-2">
      {start === "foods" && !saved ? <Button variant="quiet" disabled={busy} onClick={() => go("foods")}>Back</Button> : <span />}
      {start === "foods" && !saved && <Button variant="quiet" disabled={busy} onClick={() => finish(null)}>Make it without a store</Button>}
    </div>
  </div>;

  const leftFooter = <>
    <Button variant="primary" block status={busy ? "pending" : "idle"} onClick={() => finish(tried.current?.at ?? null)}>Try again</Button>
    {some && <Button variant="quiet" block disabled={busy} onClick={leaveOut}>Go on without them</Button>}
  </>;

  return <Sheet title={title} onClose={close}
    footer={<div className="flex flex-col gap-2">
      {problem && <Notice tone="error" title={problem} />}
      {busy && (leaving || (start === "foods" && !saved)) && <p role="status" className="m-0 text-center text-caption text-muted">
        {start === "foods" && !saved ? `Saving ${progress[0]} of ${progress[1]}…` : "Saving…"}{leaving && " This closes when it is saved."}</p>}
      {left ? leftFooter : step === "foods" ? foodsFooter : step === "store" ? storeFooter
        : <Button variant="primary" block onClick={onClose}>Start shopping</Button>}
    </div>}>
    <div ref={body} className="week-flow outline-none" role="group" aria-label={title} tabIndex={-1}>
      {start === "foods" && <div className="step-bar" role="img" aria-label={`Step ${STEPS.indexOf(step) + 1} of 3`}>
        {STEPS.map((s, i) => <span key={s} data-state={i < STEPS.indexOf(step) ? "done" : s === step ? "active" : undefined} />)}</div>}
      {left ? <div className="flex flex-col gap-3">
        <Notice tone="error" title={some ? `${left.rows.length} of ${left.of} foods did not save.` : "Your foods did not save."}>
          Check your connection, then try again. Nothing is added twice.</Notice>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">{left.rows.map((r) => <li key={r.name} className="text-body text-charcoal">{r.name}</li>)}</ul>
      </div> : <motion.div key={step} initial={reduce ? false : { opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={spring("smooth", reduce)}>
        {step === "foods" && <StepFoods week={week} failed={failed} picked={picked}
          onRetry={() => { setFailed(false); setKnown(null); setParts(null); setAttempt((n) => n + 1); }}
          onPick={(key) => setChoice((cur) => new Map(cur).set(key, !picked.has(key)))}
          people={people} peopleMax={MAX_DINERS} onPeople={setPeople} days={days} daysMax={WEEK_DAYS_MAX} onDays={setDays} />}
        {step === "store" && <StepStore phase={search.phase} trip={trip} saved={stores} country={shopCountry} area={search.area} full={full}
          newFoods={start === "foods" && !saved} askCountry={!country} onRetry={() => search.start(false)}
          onPick={(id) => { setWanted(id); setFull(false); setProblem(null); }} onForget={forget}
          onLocate={search.locate} onFind={search.find} onAsk={search.ask} />}
        {step === "ready" && <StepReady count={names.length} country={shopCountry} store={chosen} text={names.join("\n")} onChangeStore={() => go("store", !chosen)} />}
      </motion.div>}
    </div>
  </Sheet>;
}
