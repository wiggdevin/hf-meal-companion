"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import Button from "@/components/ui/Button";
import DressedSprout from "@/components/today/care/shop/DressedSprout";
import CareScenePlayer from "@/components/today/care/CareScenePlayer";
import { LEDGER_COPY, SHOP_ITEMS, canWear, itemById, words, type CareScene, type ShopItem, type Slot } from "@/components/today/care/shop/catalog";
import { equip, pendingSeeds, purchase, seeds, type EquipOutcome, type PurchaseOutcome, type ShopState } from "@/components/today/care/shop/shop-state";
import { play, readMuted, unlockAudio } from "@/components/today/care/sound";
import styles from "@/components/today/care/shop/Shop.module.css";
import { named, sceneArt, type ScenePose } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";

export type ShopRules = {
  purchase: (state: ShopState, itemId: string, actionId: string) => Promise<PurchaseOutcome | "failed">;
  equip: (state: ShopState, slot: Slot, itemId: string | null) => Promise<EquipOutcome | "failed" | "conflict">;
};
const Seed = () => <svg className={styles.seed} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
  <path d="M8 1.5c3 2.2 4.6 5 4.6 7.6A4.6 4.6 0 0 1 8 13.7a4.6 4.6 0 0 1-4.6-4.6C3.4 6.5 5 3.7 8 1.5Z" />
  <path d="M8 13.7v1.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
</svg>;
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const newActionId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID()
  : `a-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const SCENE_TILE: Record<CareScene, ScenePose> = { massage: "massage-1" };
const cap = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}`;

/** Companion shop and wardrobe: try items on, buy with Seeds, toggle wearables, or play care scenes. */
export default function CareShop({ state, onChange, today, rules, items, onRefresh, onClose }: {
  state: ShopState; onChange: (next: ShopState) => void; today: string; rules?: ShopRules;
  items?: readonly ShopItem[]; onRefresh?: () => void; onClose?: () => void;
}) {
  const offered = items ?? SHOP_ITEMS;
  const decide: ShopRules = rules ?? {
    purchase: async (from, id, actionId) => purchase(from, id, actionId, today),
    equip: async (from, slot, id) => equip(from, slot, id),
  };
  const [busy, setBusy] = useState(false), [size, setSize] = useState(196), [bought, setBought] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null), [ledgerOpen, setLedgerOpen] = useState(false);
  const [playing, setPlaying] = useState<CareScene | null>(null);
  const retry = useRef<{ itemId: string; actionId: string } | null>(null), stage = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<Partial<Record<string, HTMLButtonElement>>>({});
  const reduce = useReducedMotionConfig() ?? false, mascot = useMascot(), ledgerId = useId();
  const [said, setSaidFor] = useState({ text: "", mascot }), [saidMascot, setSaidMascot] = useState(mascot);
  if (saidMascot !== mascot) { setSaidMascot(mascot); setSaidFor({ text: "", mascot }); }
  const setSaid = (text: string) => setSaidFor({ text: named(text, mascot), mascot });

  useEffect(() => {
    const el = stage.current; if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(([{ contentRect: { width, height } }]) => {
      if (width > 0 && height > 0) setSize(Math.round(Math.max(48, Math.min(360, width * 0.82, height))));
    });
    obs.observe(el); return () => obs.disconnect();
  }, []);

  const item = chosen ? offered.find((e) => e.id === chosen) ?? itemById(chosen) ?? null : null;
  const owned = item ? state.owned.includes(item.id) : false, care = item?.scene ?? null;
  const fits = item ? canWear(item, mascot) : false, worn = Boolean(item && fits && state.equipped[item.slot] === item.id);
  const wearing: Partial<Record<Slot, string>> = Object.fromEntries(Object.entries(state.equipped)
    .filter(([, id]) => { const on = id ? itemById(id) : undefined; return on ? canWear(on, mascot) : false; }));
  if (item && fits) wearing[item.slot] = item.id;
  const pending = pendingSeeds(state), shortBy = item && !owned ? Math.max(0, item.price - state.balance) : 0;

  const choose = (next: ShopItem) => {
    if (chosen === next.id) { setChosen(null); setSaid(""); return; }
    setChosen(next.id);
    if (next.scene) setSaid("");
    else if (!canWear(next, mascot)) setSaid(`Sprout cannot wear ${words(next).the}.`);
    else if (state.equipped[next.slot] !== next.id) setSaid(`Sprout tries on ${words(next).the}.`);
  };
  const buy = async (target: ShopItem) => {
    if (busy) return;
    const withSound = !reduce && !readMuted(); if (withSound) unlockAudio();
    const actionId = retry.current?.itemId === target.id ? retry.current.actionId : newActionId();
    retry.current = { itemId: target.id, actionId }; setBusy(true);
    const out = await decide.purchase(state, target.id, actionId);
    if (out === "failed") { setBusy(false); setSaid("That did not go through. Try again."); return; }
    retry.current = null;
    if (!out.ok) {
      setBusy(false); onRefresh?.();
      setSaid(out.code === "insufficient" ? `${seeds(out.short)} more needed.` : "That one is already yours."); return;
    }
    const w = words(target), yours = `${cap(w.the)} ${w.is} yours`, bal = seeds(out.receipt.balance);
    if (target.scene || !canWear(target, mascot)) {
      setBusy(false); onChange(out.state);
      if (target.scene) { setSaid(`${yours}. ${bal}.`); setPlaying(target.scene); }
      else setSaid(`${yours}. Sprout cannot wear ${w.it}; your other companions can. ${bal}.`);
      onRefresh?.(); return;
    }
    const dressed = await decide.equip(out.state, target.slot, target.id);
    const on = typeof dressed === "object" && dressed.ok;
    setBusy(false); onChange(on ? dressed.state : out.state); setBought((n) => n + 1);
    if (withSound) play("chime");
    setSaid(on ? `${yours}, and Sprout has ${w.it} on. ${bal}.` : `${yours}. ${bal}.`); onRefresh?.();
  };
  const wear = async (target: ShopItem, on: boolean) => {
    if (busy) return;
    setBusy(true); const res = await decide.equip(state, target.slot, on ? target.id : null); setBusy(false);
    if (res === "failed") { setSaid("That did not go through. Try again."); return; }
    if (res === "conflict") { setSaid("Your companion changed on another device. Try again."); onRefresh?.(); return; }
    if (!res.ok) return;
    onChange(res.state); if (!on) { setChosen(null); tileRefs.current[target.id]?.focus(); }
    setSaid(on ? `Sprout puts on ${words(target).the}.` : `Sprout takes off ${words(target).the}.`);
  };

  const wornNames = Object.values(wearing).map((id) => itemById(id!)?.name.toLowerCase()).join(", ");
  return <section className={styles.shop} aria-label={named("Sprout's shop", mascot)}>
    <div className={styles.top}>
      <button type="button" className={`tap ${styles.balance}`} aria-expanded={ledgerOpen} aria-controls={ledgerId}
        aria-label={`${seeds(state.balance)}. ${ledgerOpen ? "Hide" : "Show"} recent Seeds`} onClick={() => setLedgerOpen((o) => !o)}>
        <Seed /><span className={styles.balanceNum}>{state.balance.toLocaleString("en-US")}</span>
        <span className={styles.balanceWord}>{state.balance === 1 ? "Seed" : "Seeds"}</span>
      </button>
      {pending > 0 && <span className={styles.pending}>+{pending} settling tonight</span>}
      {onClose && <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>}
    </div>
    <AnimatePresence>
      {ledgerOpen && <motion.div key="ledger" id={ledgerId} className={styles.ledger} role="region" aria-label="Recent Seeds"
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }} transition={reduce ? INSTANT : SPRINGS.gentle}>
        <ul className={styles.ledgerList}>
          {state.ledger.slice(0, 6).map((r) => <li key={r.id} className={styles.ledgerRow}>
            <span className={styles.ledgerDelta} data-spent={r.delta < 0 || r.status === "reversed" || undefined}>
              {r.delta > 0 ? `+${r.delta}` : r.delta}</span>
            <span className={styles.ledgerWhat}>
              {r.kind === "purchase" && r.itemId ? `${LEDGER_COPY.purchase}: ${itemById(r.itemId)?.name ?? "an item"}` : LEDGER_COPY[r.kind]}
            </span>
            <span className={styles.ledgerWhen}>
              {r.status === "pending" ? "tonight" : r.status === "reversed" ? `reversed, ${day(r.localDate)}` : day(r.localDate)}</span>
          </li>)}
        </ul>
      </motion.div>}
    </AnimatePresence>
    <div ref={stage} className={styles.stage}>
      <motion.div key={bought} className={styles.stageBody} initial={bought && !reduce ? { scale: 0.96, y: 6 } : false}
        animate={{ scale: 1, y: 0 }} transition={reduce ? INSTANT : SPRINGS.bouncy}>
        <DressedSprout wearing={wearing} size={size} mascot={mascot}
          label={named(`Sprout${wornNames ? `, wearing ${wornNames}` : ""}`, mascot)} />
      </motion.div>
    </div>
    <ul className={styles.tiles} aria-label="Items">
      {offered.map((e) => {
        const mine = state.owned.includes(e.id), on = canWear(e, mascot) && state.equipped[e.slot] === e.id;
        return <li key={e.id}>
          <button type="button" ref={(el) => { tileRefs.current[e.id] = el ?? undefined; }}
            className={`tap ${styles.tile}`} aria-pressed={chosen === e.id} onClick={() => choose(e)}
            aria-label={named(`${e.name}, ${mine ? (on ? "yours, on Sprout" : "yours") : seeds(e.price)}`, mascot)}>
            <span className={styles.tileArt}>
              <Image src={e.scene ? sceneArt(mascot, SCENE_TILE[e.scene]) : e.art} alt="" fill sizes="48px" draggable={false} />
            </span>
            {mine ? <span className={styles.tileMark}>{on ? "On" : "Yours"}</span> : <span className={styles.tilePrice}><Seed />{e.price}</span>}
          </button>
        </li>;
      })}
    </ul>
    <div className={styles.action}>
      <div className={styles.actionText}>
        <span className={styles.actionName}>{item ? item.name : "Try something on"}</span>
        <span className={styles.actionNote}>{named(!item ? "Tap an item: Sprout tries it on."
          : !care && !fits ? `${owned ? "Yours. " : ""}Sprout cannot wear ${words(item).it}; your other companions can.`
          : owned && care ? "Yours. It plays any time."
          : owned ? (worn ? `Sprout has ${words(item).it} on.` : `Yours. Sprout can wear ${words(item).it}.`)
          : shortBy > 0 ? `${seeds(shortBy)} more to go.` : `Balance after: ${seeds(state.balance - item.price)}.`, mascot)}</span>
      </div>
      {item && <div className={styles.actionButtons}>
        {/* Shared key preserves focus as Buy swaps to Wear/Take off/Play. */}
        {!owned && <Button key="action" variant="primary" size="sm" disabled={shortBy > 0 || busy}
          status={busy ? "pending" : undefined} onClick={() => void buy(item)}
          aria-label={`Buy ${words(item).the} for ${seeds(item.price)}`}>Buy · {item.price}</Button>}
        {owned && care && <Button key="action" variant="primary" size="sm" onClick={() => setPlaying(care)}>Play</Button>}
        {owned && !care && fits && !worn && <Button key="action" variant="primary" size="sm" disabled={busy}
          status={busy ? "pending" : undefined} onClick={() => void wear(item, true)}>Wear</Button>}
        {owned && worn && <Button key="action" variant="secondary" size="sm" disabled={busy}
          status={busy ? "pending" : undefined} onClick={() => void wear(item, false)}>Take off</Button>}
      </div>}
    </div>
    <p className="sr-only" aria-live="polite">{said.mascot === mascot ? said.text : ""}</p>
    <AnimatePresence>{playing && <CareScenePlayer key={playing} scene={playing} onClose={() => setPlaying(null)} />}</AnimatePresence>
  </section>;
}
