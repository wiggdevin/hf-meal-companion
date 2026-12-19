"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import CareShop from "@/components/today/care/shop/CareShop";
import DressedSprout from "@/components/today/care/shop/DressedSprout";
import { MASCOTS, MASCOT_KEYS } from "@/components/today/island/mascots";
import type { ShopState } from "@/components/today/care/shop/shop-state";
import { GalleryMain } from "@/app/design/gallery-ui";
import s from "@/app/design/gallery.module.css";
const TODAY = "2026-10-07", YDAY = "2026-10-06";
const LEDGER = [["w1", "water_goal", 1, TODAY, "pending"], ["d1", "day_recorded", 2, TODAY, "pending"],
  ["c6", "day_complete", 2, YDAY, "settled"], ["p6", "protein_goal", 1, YDAY, "settled"],
  ["d6", "day_recorded", 2, YDAY, "settled"], ["f5", "five_day_week", 5, "2026-10-05", "settled"]];
const SAMPLE: ShopState = { balance: 42, owned: ["leaf-pin"], equipped: { pin: "leaf-pin" }, rev: 1, receipts: {},
  ledger: LEDGER.map(([id, kind, delta, localDate, status]) => ({ id, kind, delta, localDate, status })) as ShopState["ledger"] };
const ACTIONS: [string, (st: ShopState) => ShopState][] = [
  ["Reset", () => SAMPLE], ["Sample: +25 Seeds", (st) => ({ ...st, balance: st.balance + 25 })],
  ["Sample: 3 Seeds", (st) => ({ ...st, balance: 3 })],
  ["Sample: dressed", (st) => ({ ...st, owned: ["leaf-pin", "mittens", "bucket-hat", "glasses", "shorts"],
    equipped: { pin: "leaf-pin", hands: "mittens", head: "bucket-hat", eyes: "glasses", legs: "shorts" } })]];
export default function ShopGallery() {
  const [state, setState] = useState<ShopState>(SAMPLE);
  return <GalleryMain title="Sprout's shop">
    <section aria-label="The open well" className={`matte ${s.well}`} style={{ aspectRatio: "350 / 460" }}>
      <CareShop state={state} onChange={setState} today={TODAY} /></section>
    <section aria-label="Every companion" className="flex flex-col gap-2">
      <h2 className="m-0 text-overline text-muted">Every companion, in what is on</h2>
      <div className="grid grid-cols-4 gap-1">{MASCOT_KEYS.map((k) => (
        <DressedSprout key={k} wearing={state.equipped} size={96} mascot={k} label={MASCOTS[k].name} />))}</div></section>
    <div className="flex flex-wrap gap-2">{ACTIONS.map(([label, fn]) => (
      <Button key={label} variant="secondary" size="sm" onClick={() => setState(fn)}>{label}</Button>))}</div></GalleryMain>; }
