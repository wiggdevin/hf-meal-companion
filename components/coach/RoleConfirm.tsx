"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import Button, { type ButtonStatus } from "@/components/ui/Button";
import AutoHeight from "@/components/ui/AutoHeight";
import Fold from "@/components/ui/Fold";
import Notice, { type NoticeTone } from "@/components/ui/Notice";
import { CONFIRM_MS, ERROR_MS } from "@/components/ui/useButtonStatus";
import { confirmHaptic } from "@/lib/haptics";
import { AccountChanged, accountKey, currentAccountOrNull } from "@/lib/device/account";
import { currentPrefStatus } from "@/lib/foods/prefs-client";
import type { CoachAction } from "@/lib/coach/actions";
import { displayName } from "@/lib/coach/actions/copy";
import {
  confirmFoodRole, roleConfirmOffer, type RoleConfirmOffer, type RoleConfirmResult, type StoredRole,
} from "@/lib/foods/role-confirm-client";
export const ROLE_WORD: Record<StoredRole, string> = { protein: "protein", carb: "carbs", fat: "fat" };
type Message = { tone: NoticeTone; title: string; body?: string };
const decisionKey = (id: string) => { const h = currentAccountOrNull(); return h ? accountKey(h, `role-confirm:${id}`) : null; };
const readDecided = (id: string) => {
  try { const k = decisionKey(id); return k !== null && localStorage.getItem(k) !== null; } catch { return false; }
};
const remember = (id: string, d: "saved" | "kept") => {
  try { const k = decisionKey(id); if (k) localStorage.setItem(k, d); } catch { /* ignore */ }
};
function refusalMessage(result: Extract<RoleConfirmResult, { fresh: unknown }>): Message {
  if (result.status !== "changed") return result.status === "not_member"
    ? { tone: "attention", title: "This food isn't in Favorites or Avoids." }
    : { tone: "attention", title: "This food is still syncing.", body: "Try again in a moment." };
  const f = result.fresh;
  const list = f?.status === "eats" ? "Favorites" : "Avoids";
  const body = !f ? "It is no longer in Favorites or Avoids."
    : f.role ? `It is now ${ROLE_WORD[f.role]} in ${list}.` : `It has no group yet in ${list}.`;
  return { tone: "attention", title: "This food's group changed. Check it again.", body };
}
export default function RoleConfirm({ action, active, confirm }: {
  action: CoachAction; active: boolean; confirm?: typeof confirmFoodRole;
}) {
  const offer = roleConfirmOffer(action);
  return offer ? <RoleConfirmBlock actionId={action.actionId} offer={offer} active={active} confirm={confirm ?? confirmFoodRole} /> : null;
}
function RoleConfirmBlock({ actionId, offer, active, confirm }: {
  actionId: string; offer: RoleConfirmOffer; active: boolean; confirm: typeof confirmFoodRole;
}) {
  const [undecided, setUndecided] = useState(() => !readDecided(actionId));
  const [checked, setChecked] = useState(() => currentAccountOrNull() === null);
  const [saved, setSaved] = useState(false), [notMember, setNotMember] = useState(false);
  const [currentRole, setCurrentRole] = useState<StoredRole | null>(offer.currentRole);
  const [message, setMessage] = useState<Message | null>(null);
  const [status, setStatus] = useState<ButtonStatus>("idle");
  const section = useRef<HTMLElement | null>(null), keepButton = useRef<HTMLButtonElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    const h = currentAccountOrNull(); if (!h) return;
    let live = true;
    void currentPrefStatus(offer.foodRefId, h).then(
      (pref) => { if (live) { if (pref?.role === offer.proposedRole) setUndecided(false); setChecked(true); } },
      () => { if (live) setChecked(true); },
    );
    return () => { live = false; };
  }, [offer.foodRefId, offer.proposedRole]);
  const locked = saved || status === "pending";
  function leave() {
    const el = section.current, focused = document.activeElement;
    setUndecided(false);
    if (!focused || focused === document.body || el?.contains(focused)) {
      const buttons = el?.closest("[data-action-id]")?.querySelectorAll<HTMLButtonElement>("button") ?? [];
      Array.from(buttons).find((b) => b.textContent === "Undo" && !el?.contains(b))?.focus({ preventScroll: true });
    }
  }
  async function onUse() {
    if (locked || notMember) return;
    if (timer.current) clearTimeout(timer.current);
    setMessage(null); setStatus("pending");
    let result: RoleConfirmResult;
    try { result = await confirm({ ...offer, currentRole }); } catch (error) {
      if (error instanceof AccountChanged) { setStatus("idle"); return; }
      setStatus("error"); timer.current = setTimeout(() => setStatus("idle"), ERROR_MS);
      setMessage({ tone: "error", title: "Could not save the food group.", body: "Try again." }); return;
    }
    if ("fresh" in result) {
      setStatus("idle"); setCurrentRole(result.fresh?.role ?? null);
      if (result.status === "not_member") {
        setNotMember(true); requestAnimationFrame(() => keepButton.current?.focus({ preventScroll: true }));
      }
      setMessage(refusalMessage(result)); return;
    }
    confirmHaptic(); setStatus("success"); setSaved(true); remember(actionId, "saved");
    timer.current = setTimeout(leave, CONFIRM_MS);
  }
  const proposed = ROLE_WORD[offer.proposedRole], name = displayName(offer.name);
  return <AnimatePresence initial={false}>
    {active && undecided && checked && <Fold key="role-confirm"><AutoHeight>
      <section ref={section} aria-label={`Food group for ${name}`} className="flex flex-col gap-3 pt-1">
        <div className="flex flex-col gap-0.5">
          <p className="m-0 text-caption font-normal text-on-charcoal">Use {name} as {proposed}?</p>
          {offer.reason && <p className="m-0 text-tiny font-normal text-on-charcoal-muted">{offer.reason}</p>}
        </div>
        {message && <Notice tone={message.tone} title={message.title} onDismiss={() => setMessage(null)}>{message.body}</Notice>}
        <div className="flex flex-wrap items-center gap-2">
          {!notMember && <Button variant="primary" size="sm" status={saved ? "success" : status}
            confirmLabel="Saved" errorLabel="Try again" aria-disabled={saved || undefined}
            onClick={() => void onUse()}>Use as {proposed}</Button>}
          <Button ref={keepButton} variant="tertiary" size="sm" disabled={locked}
            onClick={() => { if (!locked) { remember(actionId, "kept"); leave(); } }}>
            {currentRole ? `Keep as ${ROLE_WORD[currentRole]}` : "Keep as is"}
          </Button>
        </div>
      </section>
    </AutoHeight></Fold>}
  </AnimatePresence>;
}
