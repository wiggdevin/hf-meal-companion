"use client";

import { useRef, useState, type ReactNode } from "react";
import {
  Button, Chip, EmptyState, Field, ListRow, SearchField, Segmented, Surface, Toast, useButtonStatus,
} from "@/components/ui";
import { PlusIcon } from "@/components/ui/icons";
import { renderBlock } from "@/components/coach/blocks";
import DateField from "@/components/ui/DateField";
import { localIsoToday } from "@/components/ui/DatePickerSheet";
import KcalText from "@/components/ui/KcalText";
import Thinking from "@/components/ui/Thinking";
import Sheet from "@/components/Sheet";
import MealCardActions from "@/components/MealCardActions";
import PlanComposer from "@/components/plan/PlanComposer";
import PhotoResult from "@/components/plan/PhotoResult";
import DocumentPlan from "@/components/plan/DocumentPlan";
import WaterLiquid from "@/components/today/WaterLiquid";
import CupSlot from "@/components/today/CupSlot";
import { GalleryBlock } from "@/app/design/gallery-ui";
import { GALLERY_DOCUMENT_PLAN, GALLERY_MENU_RESULT, GALLERY_PLATE_RESULT } from "@/app/design/gallery-fixtures";

const SECTIONS = ["today", "body", "foods", "coach", "settings"] as const;
const VARIANTS = [
  ["primary", "Save"], ["secondary", "Plan"], ["tertiary", "Cancel"], ["ghost", "Undo"], ["danger", "Delete"],
] as const;
const SWIPES = [
  [0, "pending"], [40, "Clear peeking"], [100, "Clear caught, Delete showing"], [200, "Delete armed"],
] as const;
const TOKENS = [
  ["border border-orange-warm", "orange-warm rim"],
  ["bg-sage-wash text-sage-ink", "sage-wash / sage-ink"],
  ["border border-hairline bg-field", "field"],
] as const;
const COACH_BLOCKS = [
  ["Generative UI (a coach `ui` block)", {
    kind: "ui", v: 1, id: "gallery",
    root: { type: "card", title: "Lunch adjustment", children: [
      { type: "text", variant: "body", text: "Swap the rice for quinoa and you land on target." },
      { type: "metric_row", items: [{ label: "Calories", value: "450 kcal", delta: "-120" }, { label: "Protein", value: "42 g", delta: "+10" }] },
      { type: "food_item", name: "Grilled chicken salad", detail: "200 g breast, greens, 10 ml olive oil", grams: 320 },
      { type: "button_group", actions: [{ id: "apply", label: "Update Meal 2", variant: "primary" }, { id: "keep", label: "Keep current", variant: "quiet" }] },
    ] },
  }],
  ["Generative card (the coach's show_card: model picks parts, code fills numbers)", {
    kind: "ui", v: 1, id: "gallery-show-card",
    root: { type: "card", title: "Your day so far", children: [
      { type: "progress", items: [
        { nutrient: "kcal", value: 820, target: 2000 }, { nutrient: "protein", value: 66, target: 140 },
        { nutrient: "carbs", value: 90, target: 200 }, { nutrient: "fat", value: 25, target: 70 },
      ] },
      { type: "meal", eyebrow: "Meal 2 · 12:30 PM", name: "Chicken, brown rice and broccoli", kcal: 541, protein: 52, carbs: 56, fat: 13,
        items: ["150 g Chicken breast", "1 cup Brown rice", "1 cup Broccoli"] },
      { type: "note", eyebrow: "Next", text: "Lunch covers most of the protein you still need." },
      { type: "button_group", actions: [{ id: "log", label: "Log lunch", variant: "primary" }, { id: "swap", label: "Something lighter", variant: "outline" }] },
    ] },
  }],
] as const;
const NO_COACH = {
  isLatestAssistant: true, sendText: () => {}, logFood: () => {}, markEats: () => {},
  markAvoid: () => {}, commitLogDraft: () => {}, openFood: () => {},
} as never;
const wait = (ms: number, fail = false) =>
  new Promise<void>((res, rej) => setTimeout(() => fail ? rej(new Error("demo")) : res(), ms));
const B = (props: Parameters<typeof GalleryBlock>[0]) => (
  <GalleryBlock {...props} titleClass="section-title m-0 px-1 text-heading-sm font-semibold leading-heading-sm tracking-heading-sm" />
);
const S = ({ cls = "flex flex-col gap-3 px-4 py-4", children }: { cls?: string; children: ReactNode }) => (
  <Surface className={cls}>{children}</Surface>
);

export default function DesignGallery() {
  const [unit, setUnit] = useState<"lb" | "kg">("lb");
  const [tab, setTab] = useState<"eats" | "avoids">("eats");
  const [scanDate, setScanDate] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const noTilt = useRef(0);
  const [demoOk, demoFail, demoBlock] = [useButtonStatus(), useButtonStatus(), useButtonStatus()];
  const noop = () => {};
  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 pb-8">
      <h1 className="m-0 text-display font-light leading-none tracking-tight text-charcoal">Design</h1>
      <p className="m-0 text-caption text-muted">Every primitive in components/ui, on the real ground. Switch the section hue:</p>
      <div className="pill-in flex gap-1 p-1">
        {SECTIONS.map((s) => (
          <Chip key={s} selected={false} onClick={() => { document.documentElement.dataset.section = s; }}>{s}</Chip>
        ))}
      </div>
      <B title="Surface">
        <Surface className="px-4 py-4"><p className="m-0 text-body-md text-charcoal">card — white, hairline, soft shadow</p></Surface>
        <Surface variant="panel" className="px-4 py-4"><p className="m-0 text-body-md">panel — a light wash of the section hue</p></Surface>
        <Surface variant="sheet" className="px-4 py-4"><p className="m-0 text-body-md text-charcoal">sheet — white over the scrim</p></Surface>
      </B>
      <B title="Button"><S>
        <p className="m-0 text-tiny text-muted">Variants: primary, secondary, tertiary, ghost, danger.</p>
        <div className="flex flex-wrap items-center gap-2">
          {VARIANTS.map(([v, label]) => <Button key={v} variant={v}>{label}</Button>)}
        </div>
        <p className="m-0 text-tiny text-muted">Sizes: sm 36 (44 to hit) · md 44 · lg 52 (sheet primaries only).</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm">Small</Button><Button>Medium</Button><Button size="lg" variant="primary">Large</Button>
          <Button shape="circle" variant="primary" aria-label="Send"><PlusIcon /></Button>
        </div>
        <p className="m-0 text-tiny text-muted">States, frozen: disabled, pending, success, error.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled>Disabled</Button><Button status="pending">Saving</Button>
          <Button status="success" confirmLabel="Saved">Save</Button>
          <Button variant="primary" status="success" confirmLabel="Logged">Log lunch</Button>
          <Button status="error" errorLabel="Try again">Send</Button>
        </div>
        <p className="m-0 text-tiny text-muted">Live: press to run a 900 ms write that succeeds, or one that fails.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" status={demoOk.status} confirmLabel="Saved"
            onClick={() => { void demoOk.run(() => wait(900)); }}>Save changes</Button>
          <Button status={demoFail.status} errorLabel="Try again"
            onClick={() => { void demoFail.run(() => wait(900, true)); }}>Sync now</Button>
        </div>
        <Button variant="primary" size="lg" block status={demoBlock.status} confirmLabel="Logged"
          onClick={() => { void demoBlock.run(() => wait(900)); }}>Log this meal</Button>
      </S></B>
      <B title="Search (input tier 1)"><S>
        <SearchField label="Search foods" value={query} onValueChange={setQuery} placeholder="e.g. chicken breast" />
        <SearchField label="Search conversations" size="lg" value={query} onValueChange={setQuery} />
      </S></B>
      <B title="Elevation">
        <S cls="px-4 py-4">
          <p className="m-0 text-body-md text-charcoal">E1 — a card on the ground</p>
          <Surface nested className="mt-3 px-4 py-3"><p className="m-0 text-caption text-muted">E0 — a card inside a card: hairline, no drop</p></Surface>
        </S>
        <div className="sheet-surface px-4 py-4"><p className="m-0 text-body-md text-charcoal">E2 — floating: a pop-up, the chat overlay</p></div>
      </B>
      <B title="Field"><S>
        <Field id="d-pounds" label="Pounds" inputMode="numeric" defaultValue="160" hint="Whole numbers" />
        <Field id="d-year" label="Birth year" inputMode="numeric" defaultValue="19" error="Four digits" />
      </S></B>
      <B title="DateField"><S>
        <label className="flex flex-col gap-1 text-caption text-muted">Scan date
          <DateField label="Scan date" value={scanDate} onChange={setScanDate} allowClear max={localIsoToday()}
            className="min-h-11 w-full px-3 text-body" />
        </label>
      </S></B>
      <B title="Chip and Segmented"><S>
        <div className="pill-in grid min-h-11 grid-cols-2 gap-1 p-1" aria-label="Weight unit">
          {(["lb", "kg"] as const).map((u) => <Chip key={u} selected={unit === u} onClick={() => setUnit(u)}>{u}</Chip>)}
        </div>
        <Segmented label="Foods" panel="d-panel" value={tab} onChange={setTab}
          options={[{ value: "eats", label: "Favorites" }, { value: "avoids", label: "Avoids" }]} />
      </S></B>
      <B title="ListRow"><S cls="flex flex-col px-1 py-1">
        <ListRow title="Chicken breast, grilled" meta="165 kcal · 31 g protein" trailing="120 g" onClick={noop} />
        <ListRow title="Greek yogurt, 2 %" meta="Chobani" trailing="150 g" onClick={noop} />
        <ListRow title="A plain row" meta="no onClick, no button" />
      </S></B>
      <B title="EmptyState">
        <EmptyState title="No health data yet" body="Connect a source, or log a weight, and the last seven days appear here."
          action={<Button>Connect health sources</Button>} />
      </B>
      {COACH_BLOCKS.map(([title, block]) => <B key={title} title={title}>{renderBlock(block as never, NO_COACH)}</B>)}
      <B title="Toast"><div><Toast>Logged 1 egg, 50 g, at 09:00.</Toast></div></B>
      <B title="Thinking (components/ui/Thinking.tsx)"><S cls="flex flex-col gap-4 px-4 py-4">
        <Thinking label="Reading your photo…" />
        <div className="well inline-flex items-center gap-2 px-3 py-2"><Thinking label="Thinking" size="compact" /></div>
      </S></B>
      <B title="KcalText — the shared .kcal colour"><S cls="px-4 py-4">
        <p className="m-0 text-body-md text-charcoal"><KcalText text="537 kcal · 40P 52C 18F" /></p>
      </S></B>
      <B title="Sheet — an anchored pop-up, not a bottom sheet"><S>
        <button type="button" onClick={() => setSheetOpen(true)} className="btn-ink tap min-h-11 self-start px-4 text-caption">
          Open a sheet
        </button>
        {sheetOpen && <Sheet title="Edit meal" subtitle="Lunch" onClose={() => setSheetOpen(false)}>
          <p className="m-0 text-body-md text-charcoal">A pop-up card, anchored beside the button. No bottom placement, no drag handle.</p>
        </Sheet>}
      </S></B>
      <B title="PlanComposer — the gooey + tab"><S cls="px-4 py-4">
        <PlanComposer draft={draft} onDraft={setDraft} onSubmit={noop} onPhoto={noop} busy={false} />
      </S></B>
      <B title="Meal card swipe tray (MealCardActions)"><S cls="flex flex-col gap-4 px-4 py-4">
        {SWIPES.map(([revealed, state]) => (
          <div key={state} className="flex flex-col gap-1">
            <span className="px-1 text-tiny text-muted">{state}</span>
            <MealCardActions label="Lunch" revealed={revealed} onClear={noop} onDelete={noop} onToggle={noop}>
              <div className="surface flex min-h-16 items-center px-4" style={{ transform: `translateX(-${revealed}px)` }}>
                <span className="text-body-md font-medium text-charcoal">Lunch · Chicken and rice</span>
              </div>
            </MealCardActions>
          </div>
        ))}
      </S></B>
      <B title="PhotoResult — a plate"><S cls="px-4 py-4">
        <PhotoResult result={GALLERY_PLATE_RESULT} label="Lunch" targetKcal={520} busy={false} logging={null} onLogPlate={noop} onPick={noop} />
      </S></B>
      <B title="PhotoResult — a menu"><S cls="px-4 py-4">
        <PhotoResult result={GALLERY_MENU_RESULT} label="Dinner" targetKcal={650} busy={false} logging={null} onLogPlate={noop} onPick={noop} />
      </S></B>
      <B title="DocumentPlan"><S cls="px-4 py-4">
        <DocumentPlan result={GALLERY_DOCUMENT_PLAN} label="Breakfast" busy={false} placing={false} onUse={noop} />
      </S></B>
      <B title="Water (WaterLiquid)"><S cls="flex gap-3 px-4 py-4">
        {[0, 0.5, 0.9].map((level) => (
          <div key={level} className="relative h-28 w-20 overflow-hidden rounded-2xl border border-hairline bg-field">
            <WaterLiquid level={level} tilt={noTilt} animate={false} />
          </div>
        ))}
      </S></B>
      <B title="Cup (CupSlot)"><S cls="flex flex-wrap gap-3 px-4 py-4">
        <CupSlot water={{ cups: 0, goal: 8, unit: "cups" }} onAddCup={noop} onSetCups={noop} />
        <CupSlot water={{ cups: 4, goal: 16, unit: "oz" }} onAddCup={noop} onSetCups={noop} />
        <CupSlot water={{ cups: 9, goal: 8, unit: "cups" }} onAddCup={noop} onSetCups={noop} />
        <CupSlot />
      </S></B>
      <B title="New colour tokens (orange-warm, sage, field)"><S cls="flex flex-wrap gap-2 px-4 py-4">
        {TOKENS.map(([cls, label]) => (
          <span key={label} className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-tiny text-charcoal ${cls}`}>{label}</span>
        ))}
      </S></B>
    </main>
  );
}
