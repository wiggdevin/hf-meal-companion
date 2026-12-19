"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import AwardPlayer from "@/components/today/care/AwardPlayer";
import CareNotes, { nextNote } from "@/components/today/care/CareNotes";
import CareShop, { type ShopRules } from "@/components/today/care/shop/CareShop";
import type { Award } from "@/components/today/care/awards";
import { equipCareItem, markAccoladesSeen, markCareMessage, offeredItems, purchaseCareItem } from "@/components/today/care/care-api";
import { seeds } from "@/components/today/care/shop/shop-state";
import { unlockAudio } from "@/components/today/care/sound";
import { useCare, type CareData } from "@/components/today/care/useCare";
import { FADES, INSTANT } from "@/lib/design/motion";
import { localIsoDate } from "@/lib/settings/date";
import { named } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";
import styles from "@/components/today/care/CareLayer.module.css";

const SERVER: ShopRules = { purchase: purchaseCareItem, equip: equipCareItem };

function useModal(box: RefObject<HTMLElement | null>, open: boolean, homes: RefObject<HTMLElement | null>[]) {
  useEffect(() => {
    const el = box.current; if (!open || !el) return;
    const changed: HTMLElement[] = [];
    for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
      for (const s of Array.from(n.parentElement?.children ?? [])) {
        if (s !== n && s instanceof HTMLElement && !s.inert) { s.inert = true; changed.push(s); }
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const stops = [...el.querySelectorAll<HTMLElement>("button:not([disabled]),[href],input,[tabindex]:not([tabindex='-1'])")]
        .filter((s) => !s.closest("[inert]"));
      if (!stops.length) { e.preventDefault(); return; }
      const first = stops[0], last = stops[stops.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || !el.contains(at) || !stops.includes(at as HTMLElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (at === last || !el.contains(at))) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      changed.forEach((s) => { s.inert = false; });
      const at = document.activeElement;
      if (!at || at === document.body || !at.isConnected || el.contains(at)) {
        homes.map((r) => r.current).find((t) => t?.isConnected)?.focus({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, open]);
}

/** Seeds chip, shop sheet, award player, and care notes overlay for the companion stage. */
export default function CareLayer({ active, notesAt = "top", care: given, modalAt = "card" }: {
  active: boolean; modalAt?: "card" | "screen"; care?: CareData; notesAt?: "top" | "bottom";
}) {
  const reduce = useReducedMotionConfig() ?? false, mascot = useMascot();
  const own = useCare(given ? false : active), care = given ?? own;
  const [shopOpen, setShopOpen] = useState(false), [leaving, setLeaving] = useState({ shop: false, award: false });
  const [award, setAward] = useState<{ award: Award; message: string } | null>(null);
  const chip = useRef<HTMLButtonElement | null>(null), panel = useRef<HTMLDivElement | null>(null);
  const awardBox = useRef<HTMLDivElement | null>(null), root = useRef<HTMLDivElement | null>(null);
  const note = nextNote(care.notes), open = shopOpen && care.shop !== null;
  const closeShop = () => { setShopOpen(false); setLeaving((l) => ({ ...l, shop: true })); };

  useModal(panel, open || leaving.shop, [chip, root]);
  useModal(awardBox, award !== null || leaving.award, [chip, root]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); closeShop(); } };
    document.addEventListener("keydown", onKey); return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!active) { setShopOpen(false); setAward(null); setLeaving({ shop: false, award: false }); }
  }, [active]);

  if (!active) return null;
  const shop = care.shop, atScreen = modalAt === "screen" && typeof document !== "undefined";
  const lift = (node: ReactNode) => (atScreen ? createPortal(node, document.body) : node);
  return <div ref={root} className={styles.layer} tabIndex={-1}
    onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
    {!open && !award && <CareNotes note={note} mascot={mascot} place={notesAt}
      onWatch={(next) => {
        unlockAudio(); (chip.current ?? root.current)?.focus({ preventScroll: true });
        if (note) { care.drop(note.id); setAward({ award: next, message: note.id }); }
      }}
      onDismiss={(id) => {
        const gone = care.notes.find((n) => n.id === id); care.drop(id);
        if (gone && gone.type !== "accolade") void markCareMessage(id, "dismiss");
      }} />}
    {shop && <button ref={chip} type="button" className={`tap ${styles.chip}`} onClick={() => setShopOpen(true)} inert={open}
      aria-label={named(`${seeds(shop.state.balance)}. Open Sprout's shop`, mascot)}>
      <svg className={styles.seed} viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <path d="M8 1.5c3 2.2 4.6 5 4.6 7.6A4.6 4.6 0 0 1 8 13.7a4.6 4.6 0 0 1-4.6-4.6C3.4 6.5 5 3.7 8 1.5Z" />
      </svg><span>{shop.state.balance.toLocaleString("en-US")}</span>
    </button>}
    {lift(<AnimatePresence onExitComplete={() => setLeaving((l) => ({ ...l, shop: false }))}>
      {shop && open && <motion.div ref={panel} key="shop" role="dialog" aria-modal="true" tabIndex={-1}
        aria-label={named("Sprout's shop", mascot)} className={`matte ${styles.panel}`}
        data-screen={modalAt === "screen" || undefined}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduce ? INSTANT : FADES.base}>
        <CareShop state={shop.state} today={localIsoDate(new Date())} rules={SERVER} items={offeredItems(shop.prices)}
          onChange={(next) => care.setShop({ ...shop, state: next })} onRefresh={care.refresh} onClose={closeShop} />
      </motion.div>}
    </AnimatePresence>)}
    {lift(<div ref={awardBox} className={atScreen && (award || leaving.award) ? styles.screen : undefined}>
      <AnimatePresence onExitComplete={() => setLeaving((l) => ({ ...l, award: false }))}>
        {award && <AwardPlayer key={award.message} award={award.award} modal onClose={() => {
          void markAccoladesSeen([award.award.key]); void markCareMessage(award.message, "read");
          setAward(null); setLeaving((l) => ({ ...l, award: true }));
        }} />}
      </AnimatePresence>
    </div>)}
  </div>;
}
