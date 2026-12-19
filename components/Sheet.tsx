"use client";

import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { MORPH, SPRINGS } from "@/lib/design/motion";
import { springScrollIntoView } from "@/lib/dom/spring-scroll";
import { POPOVER_GUTTER } from "@/lib/dom/popover-place";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { usePopoverPlacement } from "@/lib/dom/use-popover-placement";
import { excludeElement, FOCUSABLE_SELECTOR, isSheetCloseKey, nextTrapFocus } from "@/lib/dom/sheet-a11y";
import AutoHeight from "@/components/ui/AutoHeight";
import { CloseIcon } from "@/components/ui/CloseButton";
import Button from "@/components/ui/Button";

export type SheetPresentationKind = "modal" | "attached" | "inset";
export type SheetInset = { label: string; glyph?: ReactNode };
type SheetProps = { title: string; subtitle?: string; header?: ReactNode; inset?: SheetInset; onClose: () => void; children: ReactNode; footer?: ReactNode };

const SheetPresentation = createContext<SheetPresentationKind>("modal");
export const AttachedSheetHost = ({ children }: { children: ReactNode }) => <SheetPresentation.Provider value="attached">{children}</SheetPresentation.Provider>;
export const InsetSheetHost = ({ children }: { children: ReactNode }) => <SheetPresentation.Provider value="inset">{children}</SheetPresentation.Provider>;
export const useSheetPresentation = () => useContext(SheetPresentation);
export const SheetTakesFocus = createContext<{ readonly current: boolean }>({ current: true });

function useTakesFocus(): boolean {
  const now = useContext(SheetTakesFocus);
  const [takes] = useState(() => now.current);
  return takes;
}

function useSheetFocus(
  ref: React.RefObject<HTMLElement | null>, onClose: () => void,
  opts: { takesFocus: boolean; present?: boolean; trap?: boolean; scrimRef?: React.RefObject<HTMLElement | null>; triggerRef?: React.RefObject<Element | null> },
) {
  const returnToRef = useRef<HTMLElement | null>(null);
  const hadFocusRef = useRef(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const present = opts.present ?? true;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!present) {
      const returnTo = returnToRef.current;
      returnToRef.current = null;
      const active = document.activeElement;
      const movedElsewhere = active instanceof HTMLElement && active !== document.body && !el.contains(active);
      if (hadFocusRef.current && !movedElsewhere && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
      hadFocusRef.current = false;
      el.inert = true;
      el.setAttribute("aria-hidden", "true");
      return;
    }
    el.inert = false;
    el.removeAttribute("aria-hidden");
    if (!returnToRef.current) {
      const active = document.activeElement;
      returnToRef.current = active instanceof HTMLElement && active !== document.body && !el.contains(active)
        ? active : (opts.triggerRef?.current instanceof HTMLElement ? opts.triggerRef.current : null);
    }
    const focusableNow = () => excludeElement(
      Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((node) => !node.hasAttribute("disabled")),
      opts.scrimRef?.current ?? null,
    );
    if (opts.takesFocus) {
      (opts.trap ? (el.querySelector<HTMLElement>("[data-autofocus]") ?? focusableNow()[0]) : el)?.focus({ preventScroll: true });
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (isSheetCloseKey(e.key)) { onCloseRef.current(); return; }
      if (opts.trap && e.key === "Tab") {
        const next = nextTrapFocus(focusableNow(), document.activeElement as HTMLElement | null, e.shiftKey);
        if (next) { e.preventDefault(); next.focus(); }
      }
    };
    const keyTarget: EventTarget = opts.trap ? document : el;
    keyTarget.addEventListener("keydown", onKeyDown as EventListener);
    return () => {
      keyTarget.removeEventListener("keydown", onKeyDown as EventListener);
      const inside = el.contains(document.activeElement);
      hadFocusRef.current = inside;
      if (inside && returnToRef.current?.isConnected) returnToRef.current.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opts.takesFocus, present]);
}

function AttachedSheet({ title, subtitle, header, onClose, children, footer }: Omit<SheetProps, "inset">) {
  const reduceMotion = useReducedMotion();
  const present = useIsPresent();
  const titleId = useId();
  const takesFocus = useTakesFocus();
  const panelRef = useRef<HTMLElement>(null);
  useSheetFocus(panelRef, onClose, { takesFocus, present });
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!present || !panel || panel.closest("[data-card-group]")) return;
    return springScrollIntoView(panel, !!reduceMotion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present]);

  return <motion.section ref={panelRef} tabIndex={-1} aria-labelledby={header ? undefined : titleId} aria-label={header ? title : undefined}
    data-attached-sheet="true" className="attached-sheet min-w-0 w-full max-w-full overflow-clip outline-none"
    initial={reduceMotion ? false : { height: 0, marginTop: 0 }} animate={{ height: "auto", marginTop: 8 }}
    exit={{ height: 0, marginTop: 0, transition: reduceMotion ? { duration: 0 } : MORPH.frame }}
    transition={reduceMotion ? { duration: 0 } : MORPH.frame}>
    <AutoHeight spring="gentle">
      <motion.div className="flex min-w-0 w-full max-w-full flex-col gap-3 px-4 pb-4 pt-3"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1, transition: reduceMotion ? { duration: 0 } : MORPH.contentIn }}
        exit={{ opacity: 0, transition: reduceMotion ? { duration: 0 } : MORPH.contentOut }}>
        <div className="flex min-w-0 shrink-0 items-start justify-between gap-3">
          {header ?? <div className="flex min-w-0 flex-col gap-0.5">
            <h2 id={titleId} className="m-0 flex items-center gap-2 text-body-md font-medium text-charcoal"><span className="truncate">{title}</span></h2>
            {subtitle && <p className="m-0 text-tiny text-muted">{subtitle}</p>}
          </div>}
          <button type="button" onClick={onClose} aria-label="Close" className="tap -mr-2 -mt-1 flex size-11 shrink-0 items-center justify-center text-muted"><CloseIcon /></button>
        </div>
        <div className="attached-sheet-body min-w-0">{children}</div>
        {footer && <div className="min-w-0 shrink-0">{footer}</div>}
      </motion.div>
    </AutoHeight>
  </motion.section>;
}

function InsetSheet({ title, subtitle, inset, onClose, children, footer }: Omit<SheetProps, "header">) {
  const takesFocus = useTakesFocus();
  const panelRef = useRef<HTMLElement>(null);
  useSheetFocus(panelRef, onClose, { takesFocus });
  return <section ref={panelRef} tabIndex={-1} aria-label={title} data-inset-sheet="true" className="flex min-w-0 w-full max-w-full flex-col gap-3 outline-none">
    <div data-sheet-mode-row="" className="flex min-h-11 min-w-0 items-center gap-2">
      {inset?.glyph && <span aria-hidden="true" className="flex shrink-0 text-primary">{inset.glyph}</span>}
      <h2 className="m-0 min-w-0 flex-1 truncate text-caption font-semibold text-charcoal">{inset?.label ?? title}</h2>
      <Button variant="ghost" shape="circle" size="sm" aria-label="Close" onClick={onClose} className="-mr-1 shrink-0 text-muted"><CloseIcon /></Button>
    </div>
    {subtitle && <p data-sheet-note="" className="-mt-2 m-0 text-tiny text-muted">{subtitle}</p>}
    <div className="min-w-0">{children}</div>
    {footer && <div className="min-w-0">{footer}</div>}
  </section>;
}

function ModalSheet({ title, subtitle, header, onClose, children, footer }: Omit<SheetProps, "inset">) {
  const reduceMotion = useReducedMotion();
  const present = useIsPresent();
  const titleId = useId();
  const takesFocus = useTakesFocus();
  const dialogRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { placement, trigger } = usePopoverPlacement(dialogRef, cardRef, bodyRef);
  const triggerRef = useRef(trigger);
  useEffect(() => { if (present) return lockBodyScroll(document.body); }, [present]);
  useSheetFocus(dialogRef, onClose, { takesFocus, present, trap: true, scrimRef, triggerRef });

  return (
    <div ref={dialogRef} className="sheet-popover-root fixed inset-0 z-[60] min-w-0 w-full max-w-full"
      role="dialog" aria-modal="true" aria-labelledby={header ? undefined : titleId} aria-label={header ? title : undefined}>
      <motion.div className="absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduceMotion ? 0.12 : 0.2 }}>
        <button ref={scrimRef} type="button" aria-label="Close" className="sheet-popover-scrim absolute inset-0" onClick={onClose} />
      </motion.div>
      <motion.div ref={cardRef} data-popover-side={placement?.side ?? "center"}
        className="sheet-surface absolute flex min-w-0 max-w-full flex-col gap-4 px-4 pb-5 pt-4"
        style={{
          top: placement?.bottom !== undefined ? "auto" : placement?.top ?? POPOVER_GUTTER, bottom: placement?.bottom,
          left: placement?.left ?? POPOVER_GUTTER, width: placement?.width ?? `calc(100% - ${POPOVER_GUTTER * 2}px)`,
          maxHeight: placement?.maxHeight, transformOrigin: placement ? `${placement.originX}px ${placement.originY}px` : "50% 50%",
        }}
        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.86 }}
        animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        exit={reduceMotion ? { opacity: 0, transition: { duration: 0.12 } } : { opacity: 0, scale: 0.86, transition: { ...SPRINGS.smooth, visualDuration: 0.24, opacity: { duration: 0.16 } } }}
        transition={reduceMotion ? { duration: 0.16 } : { ...SPRINGS.snappy, opacity: { duration: 0.18 } }}>
        <span aria-hidden="true" data-sheet-handle="" className="-mb-2 -mt-1 mx-auto h-1 w-10 shrink-0 rounded-full bg-[rgb(var(--ink-rgb)/0.16)]" />
        <div className="flex min-w-0 shrink-0 items-start justify-between gap-3">
          {header ?? <div className="flex min-w-0 flex-col gap-1 pt-1">
            <h2 id={titleId} className="m-0 break-words font-display text-heading tracking-display-md leading-[1.05] [text-wrap:balance]">{title}</h2>
            {subtitle && <p className="m-0 text-tiny font-normal leading-body-sm text-muted">{subtitle}</p>}
          </div>}
          <button type="button" onClick={onClose} aria-label="Close" className="sheet-close tap flex shrink-0 items-center justify-center"><CloseIcon /></button>
        </div>
        <div ref={bodyRef} className="sheet-body min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">{children}</div>
        {footer && <div className="min-w-0 shrink-0">{footer}</div>}
      </motion.div>
    </div>
  );
}

export default function Sheet({ inset, ...props }: SheetProps) {
  const presentation = useSheetPresentation();
  if (presentation === "inset") return <InsetSheet inset={inset} {...props} />;
  return presentation === "attached" ? <AttachedSheet {...props} /> : <ModalSheet {...props} />;
}

export function Pill({ active, muted, disabled, onClick, children }: { active?: boolean; muted?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <div className="pill inline-flex">
      <button type="button" onClick={onClick} aria-pressed={active} disabled={disabled}
        className={`pill-in tap flex items-center justify-center px-4 disabled:opacity-40 text-tiny font-normal ${active ? "text-on-primary" : muted ? "text-muted line-through" : "text-graphite"}`}
        style={active ? { background: "var(--grad-ink)" } : undefined}>{children}</button>
    </div>
  );
}
