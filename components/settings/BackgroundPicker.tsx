"use client";
import { useEffect, useState, type KeyboardEvent } from "react";
import { currentAccountOrNull, onAccountGone, onAccountReady } from "@/lib/device/account";
import { currentGround, GROUND_EVENT, saveGround } from "@/lib/design/ground-pref";
import { GROUNDS, type GroundId } from "@/lib/design/grounds";
import PickButton from "./PickButton";

/** The colour behind the cards, on this phone. It changes at the tap. */
export default function BackgroundPicker() {
  const [value, setValue] = useState<GroundId>(currentGround);
  useEffect(() => {
    const sync = () => setValue(currentGround()); sync();
    window.addEventListener(GROUND_EVENT, sync);
    const ready = onAccountReady(sync), gone = onAccountGone(sync);
    return () => { window.removeEventListener(GROUND_EVENT, sync); ready(); gone(); };
  }, []);
  const choose = (id: GroundId) => { const h = currentAccountOrNull(); if (h) saveGround(h, id); };
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return; e.preventDefault();
    const next = GROUNDS[(i + step + GROUNDS.length) % GROUNDS.length];
    choose(next.id); document.getElementById(`ground-${next.id}`)?.focus();
  };
  return <div role="radiogroup" aria-label="Background" className="grid grid-cols-2 gap-2">
    {GROUNDS.map((g, i) => {
      const on = g.id === value;
      return <PickButton key={g.id} on={on} id={`ground-${g.id}`} role="radio" aria-checked={on} className="justify-center gap-3 px-4"
        tabIndex={on ? 0 : -1} onClick={() => choose(g.id)} onKeyDown={(e) => onKey(e, i)}>
        <span aria-hidden="true" className={`ground-swatch-${g.id} size-5 rounded-full ring-1 ring-charcoal/30`} />{g.label}
      </PickButton>;
    })}
  </div>;
}
