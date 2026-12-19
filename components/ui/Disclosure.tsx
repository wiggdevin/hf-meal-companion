"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotionConfig, type Variants } from "motion/react";
import { FADES, INSTANT, SPRINGS, type SpringName } from "@/lib/design/motion";

const DEFAULT_SPRING: SpringName = "smooth";
const panelVariants = (r: boolean, s: SpringName): Variants => ({
  open: { height: "auto", transition: r ? INSTANT : SPRINGS[s] },
  closed: { height: 0, transition: r ? INSTANT : { ...SPRINGS[s], delay: 0.06 } },
});
const bodyVariants = (r: boolean): Variants => ({
  open: { opacity: 1, y: 0, transition: r ? INSTANT : { ...FADES.base, delay: 0.08 } },
  closed: { opacity: 0, y: 6, transition: r ? INSTANT : FADES.quick },
});
const setReveal = (el: HTMLElement, on: boolean) => {
  const b = el.firstElementChild as HTMLElement | null;
  if (on) { el.style.height = "auto"; if (b) { b.style.opacity = "1"; b.style.transform = "none"; } return; }
  el.style.removeProperty("height"); b?.style.removeProperty("opacity"); b?.style.removeProperty("transform");
};

function MountedPanel({ id, open, onFound, className, spring, children }: {
  id: string; open: boolean; onFound: () => void; className: string; spring: SpringName; children: ReactNode;
}) {
  const reduce = useReducedMotionConfig() ?? false, ref = useRef<HTMLDivElement | null>(null);
  const [folded, setFolded] = useState(!open), [settled, setSettled] = useState(open), [was, setWas] = useState(open);
  if (was !== open) { setWas(open); setFolded(!open && reduce); setSettled(open && reduce); }
  const hidden = !open && folded, found = useRef(onFound), revealed = useRef(false);
  useLayoutEffect(() => { found.current = onFound; });
  useLayoutEffect(() => { if (ref.current && revealed.current) { revealed.current = false; setReveal(ref.current, false); } }, [open]);
  useLayoutEffect(() => { if (ref.current && hidden && "onbeforematch" in ref.current) ref.current.setAttribute("hidden", "until-found"); }, [hidden]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const reveal = () => { revealed.current = true; setReveal(el, true); found.current(); };
    el.addEventListener("beforematch", reveal); return () => el.removeEventListener("beforematch", reveal);
  }, []);
  return <motion.div ref={ref} id={id} hidden={hidden} inert={!open} className={open && settled ? undefined : "overflow-clip"}
    initial={false} animate={open ? "open" : "closed"} variants={panelVariants(reduce, spring)}
    onAnimationComplete={(s) => { if (s === "closed" && !open) setFolded(true); if (s === "open" && open) setSettled(true); }}>
    <motion.div className={className} variants={bodyVariants(reduce)}>{children}</motion.div>
  </motion.div>;
}

function PresencePanel({ id, className, spring, children }: { id: string; className: string; spring: SpringName; children: ReactNode }) {
  const reduce = useReducedMotionConfig() ?? false, present = useIsPresent();
  return <motion.div id={id} inert={!present} aria-hidden={present ? undefined : true} className="overflow-clip"
    initial="closed" animate="open" exit="closed" variants={panelVariants(reduce, spring)}>
    <motion.div className={className} variants={bodyVariants(reduce)}>{children}</motion.div>
  </motion.div>;
}

export function DisclosurePanel({ id, open, keepMounted = true, onFound, className = "", spring = DEFAULT_SPRING, children }: {
  id: string; open: boolean; keepMounted?: boolean; onFound?: () => void; className?: string; spring?: SpringName; children: ReactNode;
}) {
  if (keepMounted) return <MountedPanel id={id} open={open} onFound={onFound ?? (() => {})} className={className} spring={spring}>{children}</MountedPanel>;
  return <AnimatePresence initial={false}>{open && <PresencePanel key="panel" id={id} className={className} spring={spring}>{children}</PresencePanel>}</AnimatePresence>;
}

export function DisclosureChevron({ open, size = 20, className = "", spring = DEFAULT_SPRING }: {
  open: boolean; size?: number; className?: string; spring?: SpringName;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  return <motion.svg className={`disclosure-chevron shrink-0 text-muted ${className}`.trim()} width={size} height={size}
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" focusable="false" initial={false} animate={{ rotate: open ? 180 : 0 }} transition={reduce ? INSTANT : SPRINGS[spring]}>
    <path d="M6 9l6 6 6-6" />
  </motion.svg>;
}

const SIZES = { md: { row: "min-h-12", title: "text-body-md", chevron: 20 }, sm: { row: "min-h-11", title: "text-caption", chevron: 16 } } as const;
export default function Disclosure({ title, aside, count, variant = "card", size = "md", divider = false, heading, titleClassName,
  truncate = false, defaultOpen = false, open: openProp, onOpenChange, keepMounted = true, className = "", bodyClassName,
  spring = DEFAULT_SPRING, children }: {
  title: ReactNode; aside?: ReactNode; count?: ReactNode; variant?: "card" | "row"; size?: keyof typeof SIZES;
  divider?: boolean; heading?: 2 | 3; titleClassName?: string; truncate?: boolean; defaultOpen?: boolean;
  open?: boolean; onOpenChange?: (open: boolean) => void; keepMounted?: boolean; className?: string; bodyClassName?: string;
  spring?: SpringName; children: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen), open = openProp ?? own;
  const setOpen = (next: boolean) => { if (openProp === undefined) setOwn(next); onOpenChange?.(next); };
  const id = useId().replace(/:/g, ""), panelId = `${id}-panel`, s = SIZES[size], note = aside ?? count;
  const toggle = <button type="button" id={`${id}-toggle`} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
    className={`disclosure-summary tap flex ${s.row} cursor-pointer items-center gap-3 ${variant === "card" ? "px-4 py-3" : "px-0 py-2"}`}>
    <span className={`min-w-0 flex-1 ${truncate ? "truncate" : "break-words"} ${titleClassName ?? `${s.title} font-medium text-charcoal`}`}>{title}</span>
    {note != null && note !== false && <span className="shrink-0 text-tiny text-muted tabular-nums">{note}</span>}
    <DisclosureChevron open={open} size={s.chevron} spring={spring} />
  </button>;
  const header = heading === 2 ? <h2 className="m-0 font-normal">{toggle}</h2> : heading === 3 ? <h3 className="m-0 font-normal">{toggle}</h3> : toggle;
  const body = <DisclosurePanel id={panelId} open={open} keepMounted={keepMounted} onFound={() => setOpen(true)} spring={spring}
    className={bodyClassName ?? (variant === "card" ? "px-4 pb-4 pt-1" : "pb-3 pt-1")}>{children}</DisclosurePanel>;
  return variant === "row"
    ? <div className={`disclosure flex flex-col ${divider ? "border-t border-hairline" : ""} ${className}`.trim()}>{header}{body}</div>
    : <div className={`shell w-full ${className}`.trim()}><div className="surface disclosure block py-1">{header}{body}</div></div>;
}
