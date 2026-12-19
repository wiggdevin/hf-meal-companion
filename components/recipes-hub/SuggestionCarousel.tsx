"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LayoutGroup, motion, useReducedMotionConfig } from "motion/react";
import AutoHeight from "@/components/ui/AutoHeight";
import SuggestionCard, { type SuggestionCardData } from "@/components/recipes-hub/SuggestionCard";
import { FADES, INSTANT } from "@/lib/design/motion";
import { DOCK_CLEARANCE, springScrollIntoView, springScrollTo } from "@/lib/dom/spring-scroll";

export type CarouselItem = SuggestionCardData & { id: string; detail: ReactNode };

/** Horizontal snap row of SuggestionCards with in-place spring expansion and dock-aware scrolling. */
export default function SuggestionCarousel({ items, label, nested = false, edge = "bleed", onOpenChange }: {
  items: CarouselItem[]; label: string; nested?: boolean; edge?: "bleed" | "tray"; onOpenChange?: (id: string | null) => void;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDetail, setShowDetail] = useState(false);
  const row = useRef<HTMLUListElement>(null); const savedScroll = useRef(0); const returnTo = useRef<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>()); const cards = useRef(new Map<string, HTMLDivElement>());
  const stopScroll = useRef<(() => void) | null>(null);
  const notify = useRef(onOpenChange); const told = useRef<string | null>(null);
  const open = items.find((i) => i.id === openId) ?? null; const shownId = open ? openId : null;
  if (openId !== null && !open) { setOpenId(null); setShowDetail(false); }
  useEffect(() => { notify.current = onOpenChange; }, [onOpenChange]);
  useEffect(() => () => stopScroll.current?.(), []);
  useEffect(() => {
    if (told.current === shownId) return;
    const lost = told.current !== null && !shownId && !returnTo.current
      && (document.activeElement === document.body || document.activeElement === null);
    told.current = shownId; notify.current?.(shownId);
    if (lost) buttons.current.values().next().value?.focus({ preventScroll: true });
  }, [shownId]);

  useLayoutEffect(() => {
    const el = row.current; if (!el) return;
    if (openId) {
      const card = el.querySelector<HTMLElement>(`[data-carousel-id="${CSS.escape(openId)}"]`);
      el.scrollLeft = card ? card.offsetLeft - (parseFloat(getComputedStyle(el).paddingLeft) || 0) : 0;
      cards.current.get(openId)?.focus({ preventScroll: true });
      if (card && card.getBoundingClientRect().bottom > window.innerHeight - DOCK_CLEARANCE) {
        stopScroll.current?.(); stopScroll.current = springScrollIntoView(card, reduce);
      }
      return;
    }
    el.scrollLeft = savedScroll.current;
    const back = returnTo.current; returnTo.current = null;
    if (back) buttons.current.get(back)?.focus({ preventScroll: true });
  }, [openId, reduce]);
  useEffect(() => {
    const card = openId && typeof ResizeObserver !== "undefined"
      ? row.current?.querySelector<HTMLElement>(`[data-carousel-id="${CSS.escape(openId)}"]`) : null;
    if (!card) return;
    let quiet: ReturnType<typeof setTimeout> | undefined; let taken = false;
    const take = () => { taken = true; }; const events = ["wheel", "touchmove", "keydown"] as const;
    events.forEach((n) => window.addEventListener(n, take, { passive: true }));
    const observer = new ResizeObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(() => {
        observer.disconnect(); if (taken) return;
        const box = card.getBoundingClientRect();
        const over = Math.min(box.bottom - (window.innerHeight - DOCK_CLEARANCE), box.top);
        if (over <= 1) return;
        stopScroll.current?.();
        stopScroll.current = springScrollTo((document.scrollingElement ?? document.documentElement).scrollTop + over, reduce);
      }, 120);
    });
    observer.observe(card);
    return () => { clearTimeout(quiet); observer.disconnect(); events.forEach((n) => window.removeEventListener(n, take)); };
  }, [openId, reduce]);

  const closeCard = () => {
    if (!openId) return; returnTo.current = openId;
    if (showDetail && open?.detail) setShowDetail(false); else setOpenId(null);
  };
  return <AutoHeight spring="gentle" className={`min-w-0 ${edge === "bleed" ? "-mx-4" : ""}`}><LayoutGroup>
    <ul ref={row} role="list" aria-label={label} data-carousel-open={shownId ? "true" : undefined}
      className={`relative flex min-w-0 list-none snap-x snap-mandatory items-start gap-3 ${
        edge === "bleed" ? "scroll-px-4 -mt-1 -mb-6 px-4 pt-2 pb-7" : "scroll-px-3 -mb-4 px-3 pt-3 pb-7"} ${
        shownId ? "overflow-x-hidden" : "overflow-x-auto overscroll-x-contain"}`}>
      {items.map((item) => {
        const isOpen = item.id === shownId; const aside = shownId !== null && !isOpen;
        return <motion.li key={item.id} data-carousel-id={item.id} aria-hidden={aside || undefined} inert={aside}
          initial={false} animate={{ opacity: aside ? 0 : 1 }} transition={reduce ? INSTANT : FADES.quick}
          className={`flex shrink-0 snap-start scroll-mt-4 ${isOpen ? "w-full" : "w-[11.5rem]"}`}>
          <SuggestionCard {...item} nested={nested} reduce={reduce} open={isOpen} showDetail={isOpen && showDetail}
            ref={(n) => { if (n) cards.current.set(item.id, n); else cards.current.delete(item.id); }}
            buttonRef={(n) => { if (n) buttons.current.set(item.id, n); else buttons.current.delete(item.id); }}
            onOpen={() => { savedScroll.current = row.current?.scrollLeft ?? 0; setOpenId(item.id); setShowDetail(true); }}
            onClose={closeCard} onDetailGone={() => setOpenId(null)} />
        </motion.li>;
      })}
    </ul>
  </LayoutGroup></AutoHeight>;
}
