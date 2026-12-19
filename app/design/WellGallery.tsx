"use client";
import { useState } from "react";
import Button from "@/components/ui/Button";
import CompanionCard, { type CompanionPreview } from "@/components/today/overview/CompanionCard";
import PondScene from "@/components/today/scene/PondScene";
import { MOMENT_KEYS, type MomentKey } from "@/components/today/scene/moments";
import type { PanelData } from "@/components/today/LiveWidgetPanels";
import { GalleryBlock, GalleryMain } from "@/app/design/gallery-ui";
const TARGETS = { kcal: 2000, protein: 150, carbs: 220, fat: 70 }, SNACK = { kcal: 240, protein: 18, carbs: 22, fat: 8 };
const day = (kcal: number, protein: number, carbs: number, fat: number, cups: number): PanelData => (
  { targets: TARGETS, consumed: { kcal, protein, carbs, fat }, partial: false, water: { cups, goal: 8, unit: "cups" } });
const SAMPLES: [string, PanelData, CompanionPreview][] = [
  ["Midday, on track — Sprout thrives", day(1020, 80, 110, 34, 4), { hour: 13.5, open: true }],
  ["Afternoon, behind — Sprout still fine", day(320, 14, 40, 10, 1), { hour: 17, open: true }],
  ["Evening, near target — collapsed", day(1850, 132, 200, 60, 7), { hour: 19 }],
  ["Over target — collapsed", day(2350, 150, 260, 82, 8), { hour: 20 }],
  ["Sprout's pond, midday", day(1020, 80, 110, 34, 4), { hour: 13.5, open: true, pond: true }],
  ["Sprout's pond, at night", day(1980, 148, 215, 68, 8), { hour: 22.5, open: true, pond: true }],
  ["Night — Sprout asleep", day(1980, 148, 215, 68, 8), { hour: 22.5, open: true }]];
const CLS = "m-0 text-caption font-semibold text-muted";
function Live({ data, preview }: { data: PanelData; preview: CompanionPreview }) {
  const [st, setSt] = useState(data);
  const addCup = () => setSt((d) => ({ ...d, water: d.water && { ...d.water, cups: d.water.cups + 1 } }));
  const eat = () => setSt((d) => ({ ...d, consumed: { kcal: d.consumed.kcal + SNACK.kcal,
    protein: d.consumed.protein + SNACK.protein, carbs: d.consumed.carbs + SNACK.carbs, fat: d.consumed.fat + SNACK.fat } }));
  return <><CompanionCard data={{ ...st, when: "today" }} mascot="sprout" active preview={preview} />
    <div className="flex gap-2 pt-2"><Button variant="secondary" size="sm" onClick={addCup}>Add a cup</Button>
      <Button variant="secondary" size="sm" onClick={eat}>Eat a snack</Button>
      <Button variant="ghost" size="sm" onClick={() => setSt(data)}>Reset</Button></div></>; }
export default function WellGallery() {
  const [demo, setDemo] = useState<MomentKey>("pebble");
  return <GalleryMain title="Companion"><GalleryBlock title="Pond moments" className="gap-2" titleClass={CLS}>
      <div className="matte overflow-hidden rounded-[24px] bg-charcoal-deep px-[14px] pb-[44px]">
        <PondScene key={demo} demo={demo} data={day(1020, 80, 110, 34, 4)}
          pet={{ mood: "content", vitality: 0.7, line: "Sprout is doing fine." }} /></div>
      <div className="flex flex-wrap gap-2">{MOMENT_KEYS.map((k) => (
        <Button key={k} variant={k === demo ? "primary" : "secondary"} size="sm" onClick={() => setDemo(k)}>{k}</Button>))}</div>
    </GalleryBlock>{SAMPLES.map(([title, data, preview]) => <GalleryBlock key={title} title={title} className="gap-2" titleClass={CLS}>
      <Live data={data} preview={preview} /></GalleryBlock>)}</GalleryMain>; }
