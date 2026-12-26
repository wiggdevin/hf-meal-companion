"use client";
import { useEffect, useRef, useState } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { onFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { readBasket, startCart, type BasketAnswer, type BasketAsk } from "@/lib/shopping/kroger/client";
import type { BasketItem, KrogerBasket } from "@/lib/shopping/kroger/contract";
import { priceOf } from "@/lib/shopping/kroger/price";

export type CartPort = { read: typeof readBasket; start: typeof startCart; leave: (url: string) => void };
export const cartPort: CartPort = { read: readBasket, start: startCart, leave: (url) => window.location.assign(url) };
export type CartPhase = { kind: "none" } | { kind: "loading" } | { kind: "failed"; message: string; wait: boolean } | { kind: "ready"; basket: KrogerBasket };
/** When the person comes back with the browser's Back button, the button must work again. */
const LEAVING_MS = 5_000;
/** After this long, or after the app was away, the cart is read again before anything is sent. */
const FRESH_MS = 10 * 60_000;
const clock = () => Date.now();
/** Food by food the same product, as many of it, at the same price, and as sure. */
const holds = (now: readonly BasketItem[], before: readonly BasketItem[]) => before.every((p) => now.some((n) => n.upc === p.upc && n.quantity === p.quantity && n.check === p.check && priceOf(n) === priceOf(p)));

/** The Kroger products for the list, and the way to the person's own cart there. `at` is null when there is no Kroger store to ask, and `list` says what is open, with the amounts. */
export function useKrogerCart(account: AccountHandle, at: BasketAsk | null, list: string, port: CartPort = cartPort) {
  const [round, setRound] = useState(0), [answer, setAnswer] = useState<{ key: number; got: BasketAnswer } | null>(null);
  const [choice, setChoice] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const { periodId, lat, lon } = at ?? { periodId: null, lat: 0, lon: 0 }, asked = JSON.stringify([periodId, lat, lon, round, list]);
  // Every visit to the cart is a new one, also to the same store: what was read or sent for the last one is not for this one.
  const [visit, setVisit] = useState({ asked, key: 0 }), { key } = visit;
  if (visit.asked !== asked) {
    setVisit({ asked, key: key + 1 });
    // What the person ticked after a look at the label was ticked for that cart. What they took out stays out.
    setChoice((cur) => new Map([...cur].filter(([, on]) => !on)));
  }
  const [trip, setTrip] = useState<{ key: number; at: "asking" | "left" } | null>(null), leaving = trip?.key === key, left = leaving && trip.at === "left";
  const [failed, setFailed] = useState<{ key: number; why: string } | null>(null), problem = failed?.key === key ? failed.why : null;
  const shown = useRef<number | null>(null), readAt = useRef(0), away = useRef(false);
  useEffect(() => { shown.current = key; return () => { shown.current = null; }; }, [key]);
  useEffect(() => {
    if (periodId === null) return;
    let live = true;
    void port.read(account, { periodId, lat, lon }).then((got) => { if (live) { readAt.current = clock(); away.current = document.visibilityState === "hidden"; setAnswer({ key, got }); } });
    return () => { live = false; };
  }, [account, key, lat, lon, periodId, port]);
  // Another food rule can change every product here, and what was ticked under the old rules is not ticked under the new ones.
  useEffect(() => {
    if (periodId === null) return;
    const off = onFoodRulesChanged(() => { setChoice(new Map()); setRound((n) => n + 1); }), gone = () => { if (document.visibilityState === "hidden") away.current = true; };
    document.addEventListener("visibilitychange", gone);
    return () => { off(); document.removeEventListener("visibilitychange", gone); };
  }, [periodId]);
  useEffect(() => {
    // Only once the page is on its way: a second tap during a slow answer would start a second sign-in.
    if (!left) return;
    const timer = setTimeout(() => setTrip(null), LEAVING_MS);
    return () => clearTimeout(timer);
  }, [left]);

  const got = answer?.key === key ? answer.got : null;
  const phase: CartPhase = periodId === null || got?.status === "none" ? { kind: "none" } : got === null ? { kind: "loading" }
    : got.status === "failed" ? { kind: "failed", message: got.message, wait: got.wait === true } : { kind: "ready", basket: got.basket };
  // A product the app could not check against the food rules is the person's own choice.
  const isOn = (item: BasketItem) => choice.get(item.upc) ?? !item.check;
  const before = phase.kind === "ready" ? phase.basket.items : [], picked = before.filter(isOn);
  const send = async () => {
    if (leaving || !picked.length || periodId === null) return;
    setTrip({ key, at: "asking" }); setFailed(null);
    // Another store was chosen, the list changed, or the sheet was closed, while Kroger answered: then nobody is sent away.
    const here = () => shown.current === key;
    try {
      if (away.current || clock() - readAt.current > FRESH_MS) {
        const now = await port.read(account, { periodId, lat, lon });
        if (!here()) return;
        if (now.status === "failed") throw new Error(now.message);
        away.current = false; readAt.current = clock();
        const items = now.status === "ok" ? now.basket.items : [];
        if (items.length !== before.length || !holds(items, before)) {
          // What the person took out stays out. What they ticked stays for a product that is as it was.
          setChoice((cur) => new Map([...cur].filter(([upc, on]) => !on || holds(items, before.filter((i) => i.upc === upc)))));
          setAnswer({ key, got: now }); setTrip(null); setFailed({ key, why: "Your cart changed. Look at it again." }); return;
        }
      }
      const url = await port.start(account, picked.map((i) => ({ upc: i.upc, quantity: i.quantity })));
      if (here()) { setTrip({ key, at: "left" }); port.leave(url); }
    } catch (cause) {
      if (here()) { setTrip(null); setFailed({ key, why: cause instanceof Error ? cause.message : "That did not work. Try again." }); }
    }
  };
  return { phase, isOn, picked, leaving, problem, send,
    total: picked.reduce((sum, i) => sum + priceOf(i) * i.quantity, 0),
    flip: (item: BasketItem) => { if (!leaving) setChoice((cur) => new Map(cur).set(item.upc, !isOn(item))); },
    retry: () => setRound((n) => n + 1) };
}
export type KrogerCartState = ReturnType<typeof useKrogerCart>;
