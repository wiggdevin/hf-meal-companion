"use client";

import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { AnimatePresence, animate, motion, useMotionTemplate, useMotionValue, useTransform, useVelocity } from "motion/react";
import { Dumbbell, House, ShoppingBasket, Users, type LucideIcon } from "lucide-react";
import {
  BUBBLE, COMPACT_TAB_GAP, FADE, INSTANT, LEAD_EDGE, MORPH, PAD, PRESS, TAB_GAP, TAB_MIN, TRAIL_EDGE, lensVar, sheen, sheenOff,
} from "@/components/dock/dock-motion";
import styles from "@/components/TabBar.module.css";

type Tab = { href: string; label: string; icon: LucideIcon; room?: number };
export const TABS: Tab[] = [
  { href: "/", label: "Today", icon: House },
  { href: "/shop", label: "Shop", icon: ShoppingBasket },
  { href: "/train", label: "Train", icon: Dumbbell },
  { href: "/community", label: "Community", icon: Users, room: 80 },
];
const TAB_OF_PAGE: Record<string, string> = { "/body": "/train", "/week": "/", "/foods": "/", "/recipes": "/" };
const TAB_ROOMS = TABS.map((t) => t.room);
let lastTabIndex = 0;

export function tabIndexFor(pathname: string): number {
  const page = `/${pathname.split("/")[1] ?? ""}`;
  return TABS.findIndex((t) => t.href === (TAB_OF_PAGE[page] ?? page));
}
export function rememberTab(index: number) { if (index >= 0) lastTabIndex = index; }

type Slot = { x: number; w: number };
export function tabSlots(width: number, rooms: readonly (number | undefined)[], gap: number = TAB_GAP): Slot[] {
  const space = width - PAD * 2 - gap * (rooms.length - 1), equal = space / rooms.length;
  const wide = rooms.filter((r) => (r ?? 0) > equal).length;
  const widest = wide ? (space - TAB_MIN * (rooms.length - wide)) / wide : 0;
  const widths = rooms.map((r) => ((r ?? 0) > equal ? Math.max(equal, Math.min(r!, widest)) : 0));
  const share = (space - widths.reduce((sum, w) => sum + w, 0)) / (rooms.length - wide || 1);
  let x = PAD;
  return widths.map((own) => { const slot = { x, w: own || share }; x += slot.w + gap; return slot; });
}

function TabFace({ tab, active }: { tab: Tab; active: boolean }) {
  const Icon = tab.icon;
  return <>
    <Icon size={20} strokeWidth={active ? 2 : 1.5} aria-hidden="true" className="shrink-0" />
    <span className={`max-w-full truncate text-tiny leading-4 ${active ? "font-semibold" : "font-medium"}`}>{tab.label}</span>
  </>;
}

function useLens(slots: Slot[] | null, active: number, reduce: boolean, rowWidth: number) {
  const prevWidth = useRef(rowWidth), placed = useRef(false);
  const left = useMotionValue(0), right = useMotionValue(0), shown = useMotionValue(0);
  const target = slots && active >= 0 ? slots[active] : null;
  const targetX = target?.x ?? null, targetR = target ? target.x + target.w : null;
  useLayoutEffect(() => {
    const resized = prevWidth.current !== rowWidth;
    prevWidth.current = rowWidth;
    if (targetX === null || targetR === null) {
      if (reduce) shown.jump(0); else animate(shown, 0, FADE);
      placed.current = false;
      return;
    }
    if (!placed.current || reduce || resized) {
      left.jump(targetX); right.jump(targetR);
      if (reduce) shown.jump(1); else animate(shown, 1, { duration: 0.22 });
      placed.current = true;
      return;
    }
    const rightward = targetX > left.get();
    const l = animate(left, targetX, rightward ? TRAIL_EDGE : LEAD_EDGE);
    const r = animate(right, targetR, rightward ? LEAD_EDGE : TRAIL_EDGE);
    return () => { l.stop(); r.stop(); };
  }, [targetX, targetR, reduce, rowWidth, left, right, shown]);
  const width = useTransform(() => right.get() - left.get());
  const scaleY = useTransform(useVelocity(left), [-2600, 0, 2600], [0.86, 1, 0.86]);
  return { left, right, width, scaleY, shown, scale: useTransform(shown, [0, 1], [0.7, 1]) };
}

/** Four-tab liquid-lens capsule; collapses to the active tab icon while the assistant is open. */
export default function TabCapsule({ activeIndex, folded, width, compact, reduce, onUnfold }: {
  activeIndex: number; folded: boolean; width: number; compact: boolean; reduce: boolean; onUnfold: () => void;
}) {
  const measured = width > 0;
  const slots = measured ? tabSlots(width, TAB_ROOMS, compact ? COMPACT_TAB_GAP : TAB_GAP) : null;
  const lens = useLens(slots, activeIndex, reduce, width);
  const layerWidth = useMotionValue(width);
  useLayoutEffect(() => { layerWidth.set(width); }, [width, layerWidth]);
  const rightInset = useTransform(() => layerWidth.get() - lens.right.get());
  const reveal = useMotionTemplate`inset(0px ${rightInset}px 0px ${lens.left}px round 26px)`;
  const activeSlot = slots && activeIndex >= 0 ? slots[activeIndex] : null;
  const still = activeSlot ? `inset(0px ${width - activeSlot.x - activeSlot.w}px 0px ${activeSlot.x}px round 26px)` : "inset(0px 100%)";
  const FoldedIcon = TABS[activeIndex >= 0 ? activeIndex : lastTabIndex].icon;
  const tabClass = `flex h-[52px] min-w-11 flex-col items-center justify-center gap-0.5 rounded-full ${compact ? "px-0" : "px-1 max-[359px]:px-0"}`;

  const renderTabs = (face: "base" | "ink") => TABS.map((tab, index) => {
    const active = index === activeIndex, slot = slots?.[index];
    const key = measured ? `${tab.href}:placed` : tab.href;
    const style = slot ? { position: "absolute" as const, left: slot.x, width: slot.w, top: PAD }
      : { flexGrow: tab.room ? 0 : 1, flexBasis: tab.room ?? 0 };
    if (face === "ink") return <motion.span key={key} aria-hidden="true" className={tabClass} style={style}>
      <TabFace tab={tab} active={active} /></motion.span>;
    return <motion.div key={key} className="flex h-[52px] min-w-11" style={style}>
      <Link href={tab.href} aria-current={active ? "page" : undefined} onClick={() => { lastTabIndex = index; }}
        className={`${styles.tab} ${tabClass} tap w-full min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}>
        <motion.span className="flex max-w-full flex-col items-center justify-center gap-0.5"
          whileTap={reduce ? undefined : { scale: 0.86 }} transition={PRESS}>
          <TabFace tab={tab} active={active} />
        </motion.span>
      </Link>
    </motion.div>;
  });

  return <motion.div data-dock-capsule="true" className={`${styles.glass} relative h-16 shrink-0 overflow-hidden`}
    style={{ ...lensVar(folded ? "round" : "pill"), flexBasis: BUBBLE, minWidth: 0 }}
    initial={false} animate={{ flexGrow: folded ? 0 : 1 }} transition={reduce ? INSTANT : MORPH}
    whileTap={reduce || folded ? undefined : { scale: 0.985 }} onPointerMove={sheen} onPointerLeave={sheenOff}>
    <motion.div inert={folded} aria-hidden={folded || undefined}
      className={`absolute inset-y-0 left-0 ${measured ? "" : "right-0 flex items-center gap-1 p-1.5 max-[359px]:gap-0"}`}
      style={measured ? { width } : undefined} initial={false}
      animate={folded ? { opacity: 0, scale: 0.9, filter: "blur(8px)" } : { opacity: 1, scale: 1, filter: "blur(0px)" }}
      transition={reduce ? INSTANT : folded ? FADE : { ...FADE, delay: 0.08 }}>
      {measured && <motion.span aria-hidden="true" data-dock-lens="true" className={styles.lens}
        style={{ x: lens.left, width: lens.width, scaleY: lens.scaleY, opacity: lens.shown, scale: lens.scale, top: PAD }} />}
      {renderTabs("base")}
      {measured && <motion.div aria-hidden="true" className={styles.ink} style={{ clipPath: reduce ? still : reveal }}>
        {renderTabs("ink")}</motion.div>}
    </motion.div>
    <AnimatePresence initial={false}>
      {folded && <motion.button key="unfold" type="button" onClick={onUnfold} aria-label="Show all tabs" title="Show all tabs"
        className={`${styles.tab} tap absolute inset-0 flex items-center justify-center rounded-full`}
        initial={reduce ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
        exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.6, transition: { duration: 0.12 } }}
        transition={reduce ? INSTANT : { ...PRESS, delay: 0.1 }} whileTap={reduce ? undefined : { scale: 0.86 }}>
        <FoldedIcon size={22} strokeWidth={1.6} aria-hidden="true" />
      </motion.button>}
    </AnimatePresence>
  </motion.div>;
}
