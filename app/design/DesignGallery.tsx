"use client";
import { useRef, useState, type ReactNode } from "react";
import { Button, CardFrame, Chip, EmptyState, Field, ListRow, SearchField, Segmented, Surface, Toast,
  useButtonStatus } from "@/components/ui";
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
import type { DocumentPlanResult } from "@/lib/plan/document-types";
import type { InspireResult } from "@/lib/plan/inspire-types";
import { GalleryBlock, GalleryMain } from "@/app/design/gallery-ui";
const SECTIONS = ["today", "body", "foods", "coach", "settings"] as const;
const VARIANTS = [["primary", "Save"], ["secondary", "Plan"], ["tertiary", "Cancel"], ["ghost", "Undo"], ["danger", "Delete"]] as const;
const SWIPES = [[0, "pending"], [40, "Clear peeking"], [100, "Clear caught, Delete showing"], [200, "Delete armed"]] as const;
const TOKENS = [["border border-orange-warm", "orange-warm rim"], ["bg-sage-wash text-sage-ink", "sage-wash / sage-ink"],
  ["border border-hairline bg-field", "field"]] as const;
const SURFACES = [[undefined, "card — white, hairline, soft shadow"], ["panel", "panel — a light wash of the section hue"],
  ["sheet", "sheet — white over the scrim"]] as const;
const NUMS = [["text-numeral-xl kcal", "1,860"], ["text-numeral-lg text-charcoal", "7"],
  ["text-numeral-md text-graphite", "64 oz"]] as const;
const CUPS = [{ cups: 0, goal: 8, unit: "cups" }, { cups: 4, goal: 16, unit: "oz" }, { cups: 9, goal: 8, unit: "cups" }] as const;
const ROWS = [["Chicken breast, grilled", "165 kcal · 31 g protein", "120 g"], ["Greek yogurt, 2 %", "Chobani", "150 g"]] as const;
const FROZEN = [["Disabled", { disabled: true }], ["Saving", { status: "pending" }],
  ["Save", { status: "success", confirmLabel: "Saved" }],
  ["Log lunch", { variant: "primary", status: "success", confirmLabel: "Logged" }],
  ["Send", { status: "error", errorLabel: "Try again" }]] as const;
const PLATE: InspireResult = { kind: "plate", title: "Chicken, rice and broccoli", ingredients: ["chicken breast", "rice", "broccoli"],
  plate: { kcal: 480, protein: 42, carbs: 46, fat: 14, title: "Chicken, rice and broccoli",
    items: [{ name: "Chicken breast", grams: 150 }, { name: "Rice", grams: 180 }, { name: "Broccoli", grams: 90 }] } };
const MENU: InspireResult = { kind: "menu", title: null, ingredients: [], menu: [
  { name: "Grilled salmon, greens", kcal: 520, protein: 38, carbs: 20, fat: 26, tip: "dressing on the side", check: null },
  { name: "Steak frites", kcal: 780, protein: 40, carbs: 55, fat: 38, tip: null, check: "Confirm the sauce has no dairy" }] };
const DOC_PLAN: DocumentPlanResult = { kind: "meal_plan", title: "3-day reset",
  days: [{ label: "Mon", meals: [{ name: "Oats and berries", time: "7:30 AM", foods: [{ name: "Oats", amount: "60 g" }] }] },
    { label: "Tue", meals: [{ name: "Chicken and rice", time: "12:30 PM", foods: [] }] },
    { label: "Wed", meals: [{ name: "Salmon and greens", time: "6:30 PM", foods: [] }] }],
  match: { day: 0, meal: 0, title: "Oats and berries", totals: { kcal: 320, protein: 12, carbs: 54, fat: 6 },
    items: [{ name: "Oats", grams: 60, foodRefId: "food-oats", catalogFoodRevisionId: null,
      kcalPer100g: 389, proteinPer100g: 17, carbsPer100g: 66, fatPer100g: 7, verdict: "allowed" }],
    left: [{ name: "Honey", amount: "1 tsp", reason: "Not in your foods yet" }] } };
const COACH_BLOCKS = [
  ["Generative UI (a coach `ui` block)", { kind: "ui", v: 1, id: "gallery", root: { type: "card", title: "Lunch adjustment", children: [
    { type: "text", variant: "body", text: "Swap the rice for quinoa and you land on target." },
    { type: "metric_row", items: [{ label: "Calories", value: "450 kcal", delta: "-120" },
      { label: "Protein", value: "42 g", delta: "+10" }] },
    { type: "food_item", name: "Grilled chicken salad", detail: "200 g breast, greens, 10 ml olive oil", grams: 320 },
    { type: "button_group", actions: [{ id: "apply", label: "Update Meal 2", variant: "primary" },
      { id: "keep", label: "Keep current", variant: "quiet" }] }] } }],
  ["Generative card (the coach's show_card: model picks parts, code fills numbers)", {
    kind: "ui", v: 1, id: "gallery-show-card", root: { type: "card", title: "Your day so far", children: [
      { type: "progress", items: [{ nutrient: "kcal", value: 820, target: 2000 }, { nutrient: "protein", value: 66, target: 140 },
        { nutrient: "carbs", value: 90, target: 200 }, { nutrient: "fat", value: 25, target: 70 }] },
      { type: "meal", eyebrow: "Meal 2 · 12:30 PM", name: "Chicken, brown rice and broccoli", kcal: 541, protein: 52, carbs: 56, fat: 13,
        items: ["150 g Chicken breast", "1 cup Brown rice", "1 cup Broccoli"] },
      { type: "note", eyebrow: "Next", text: "Lunch covers most of the protein you still need." },
      { type: "button_group", actions: [{ id: "log", label: "Log lunch", variant: "primary" },
        { id: "swap", label: "Something lighter", variant: "outline" }] }] } }],
  ["Question on a card (tick, then send) with the way to a page", {
    kind: "ui", v: 1, id: "gallery-question", root: { type: "card", title: "Dinner tonight", children: [
      { type: "question", ask: "Which of these look good?", pick: "many", options: ["Salmon", "Tofu", "Rice", "Green beans"] },
      { type: "link", page: "shop" }] } }],
] as const;
const NO_COACH = { isLatestAssistant: true, sendText: () => {}, logFood: () => {}, markEats: () => {},
  markAvoid: () => {}, commitLogDraft: () => {}, openFood: () => {} } as never;
const wait = (ms: number, fail = false) => new Promise<void>((res, rej) => setTimeout(() => fail ? rej(new Error("demo")) : res(), ms));
const B = (p: Parameters<typeof GalleryBlock>[0]) => (
  <GalleryBlock {...p} titleClass="section-title m-0 px-1 text-heading-sm font-semibold leading-heading-sm tracking-heading-sm" />);
const BS = ({ title, cls = "flex flex-col gap-3 px-4 py-4", children }: { title: string; cls?: string; children: ReactNode }) => (
  <B title={title}><Surface className={cls}>{children}</Surface></B>);
const Note = ({ children }: { children: string }) => <p className="m-0 text-tiny text-muted">{children}</p>;
const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2">{children}</div>;
const Cap = ({ children }: { children: string }) => <p className="m-0 text-caption text-graphite">{children}</p>;
function CardsSection() {
  const [taps, setTaps] = useState(0);
  const fig = (cls: string, v: string, l: string) => <p className="m-0 flex items-baseline gap-2">
    <span className={`numeral ${cls}`}>{v}</span><span className="text-caption text-muted">{l}</span></p>;
  return <B title="Cards" note="CardFrame sizes, levels and tones. Each step differs from the one behind it.">
    <CardFrame size="sm" title="Small" meta="12 px padding, 16 px radius"><Cap>A compact row card.</Cap></CardFrame>
    <CardFrame size="md" title="Medium" meta="16 px padding, 24 px radius"
      aside={<span className="text-caption tabular-nums">3</span>}><Cap>The default card.</Cap></CardFrame>
    <CardFrame size="lg" title="Large" meta="20 px padding, 32 px radius"
      footer={<Button variant="secondary" size="sm">Edit</Button>}><Cap>A page-level card with a footer action.</Cap></CardFrame>
    <CardFrame size="lg" title="Raised" meta="On the ground: E1, the card shadow">
      <CardFrame size="md" title="Inset" meta="Inside a card: one shade down, a hairline, no shadow">
        <CardFrame size="sm" title="Card again" meta="Inside the inset: the card face, no shadow">
          <Cap>No fourth level.</Cap></CardFrame></CardFrame></CardFrame>
    <CardFrame size="md" tone="olive" title="Olive" meta="A call to action">
      <p className="m-0 text-caption">Primary fill with cream text.</p></CardFrame>
    <CardFrame size="md" tone="recess" title="Recess" meta="The inset face, standing alone" />
    <CardFrame size="lg" tone="ink" title="Ink" meta="The hero card: charcoal, cream text">
      {fig("text-numeral-xl kcal", "1,240", "kcal left")}
      <CardFrame size="sm" title="Ink inset" meta="Inside an ink card: one step down into the charcoal">
        {fig("text-numeral-md text-charcoal", "96 g", "protein left")}</CardFrame></CardFrame>
    <CardFrame size="md" title="Numerals" meta="text-numeral-xl, lg and md, with .numeral"><div className="flex items-baseline gap-4">
      {NUMS.map(([c, v]) => <span key={v} className={`numeral ${c}`}>{v}</span>)}</div></CardFrame>
    <CardFrame size="sm" title="Whole card is a button" meta={`Taps: ${taps}`} onClick={() => setTaps((n) => n + 1)} /></B>;
}
export default function DesignGallery() {
  const [unit, setUnit] = useState<"lb" | "kg">("lb"), [tab, setTab] = useState<"eats" | "avoids">("eats");
  const [scanDate, setScanDate] = useState<string | null>(null), [sheetOpen, setSheetOpen] = useState(false);
  const [draft, setDraft] = useState(""), [query, setQuery] = useState(""), noTilt = useRef(0);
  const [ok, fail, blk] = [useButtonStatus(), useButtonStatus(), useButtonStatus()], noop = () => {};
  return <GalleryMain title="Design" className="max-w-md gap-6 pb-8" headingClass="text-display font-light leading-none tracking-tight">
    <p className="m-0 text-caption text-muted">Every primitive in components/ui, on the real ground. Switch the section hue:</p>
    <div className="pill-in flex gap-1 p-1">{SECTIONS.map((s) => (
      <Chip key={s} selected={false} onClick={() => { document.documentElement.dataset.section = s; }}>{s}</Chip>))}</div>
    <B title="Surface">{SURFACES.map(([v, t]) => <Surface key={t} variant={v} className="px-4 py-4">
      <p className={`m-0 text-body-md ${v === "panel" ? "" : "text-charcoal"}`}>{t}</p></Surface>)}</B>
    <BS title="Button"><Note>Variants: primary, secondary, tertiary, ghost, danger.</Note>
      <Row>{VARIANTS.map(([v, l]) => <Button key={v} variant={v}>{l}</Button>)}</Row>
      <Note>Sizes: sm 36 (44 to hit) · md 44 · lg 52 (sheet primaries only).</Note>
      <Row><Button size="sm">Small</Button><Button>Medium</Button><Button size="lg" variant="primary">Large</Button>
        <Button shape="circle" variant="primary" aria-label="Send"><PlusIcon /></Button></Row>
      <Note>States, frozen: disabled, pending, success, error.</Note>
      <Row>{FROZEN.map(([l, p]) => <Button key={l} {...p}>{l}</Button>)}</Row>
      <Note>Live: press to run a 900 ms write that succeeds, or one that fails.</Note>
      <Row><Button variant="primary" status={ok.status} confirmLabel="Saved"
          onClick={() => { void ok.run(() => wait(900)); }}>Save changes</Button>
        <Button status={fail.status} errorLabel="Try again"
          onClick={() => { void fail.run(() => wait(900, true)); }}>Sync now</Button></Row>
      <Button variant="primary" size="lg" block status={blk.status} confirmLabel="Logged"
        onClick={() => { void blk.run(() => wait(900)); }}>Log this meal</Button></BS>
    <BS title="Search (input tier 1)"><SearchField label="Search foods" value={query} onValueChange={setQuery}
      placeholder="e.g. chicken breast" />
      <SearchField label="Search conversations" size="lg" value={query} onValueChange={setQuery} /></BS>
    <B title="Elevation"><Surface className="px-4 py-4"><p className="m-0 text-body-md text-charcoal">E1 — a card on the ground</p>
      <Surface nested className="mt-3 px-4 py-3">
        <p className="m-0 text-caption text-muted">E0 — a card inside a card: hairline, no drop</p></Surface></Surface>
      <div className="sheet-surface px-4 py-4">
        <p className="m-0 text-body-md text-charcoal">E2 — floating: a pop-up, the chat overlay</p></div></B>
    <BS title="Field"><Field id="d-pounds" label="Pounds" inputMode="numeric" defaultValue="160" hint="Whole numbers" />
      <Field id="d-year" label="Birth year" inputMode="numeric" defaultValue="19" error="Four digits" /></BS>
    <BS title="DateField"><label className="flex flex-col gap-1 text-caption text-muted">Scan date
      <DateField label="Scan date" value={scanDate} onChange={setScanDate} allowClear max={localIsoToday()}
        className="min-h-11 w-full px-3 text-body" /></label></BS>
    <BS title="Chip and Segmented"><div className="pill-in grid min-h-11 grid-cols-2 gap-1 p-1" aria-label="Weight unit">
      {(["lb", "kg"] as const).map((u) => <Chip key={u} selected={unit === u} onClick={() => setUnit(u)}>{u}</Chip>)}</div>
      <Segmented label="Foods" panel="d-panel" value={tab} onChange={setTab}
        options={[{ value: "eats", label: "Favorites" }, { value: "avoids", label: "Avoids" }]} /></BS>
    <BS title="ListRow" cls="flex flex-col px-1 py-1">{ROWS.map(([t, m, tr]) => (
      <ListRow key={t} title={t} meta={m} trailing={tr} onClick={noop} />))}
      <ListRow title="A plain row" meta="no onClick, no button" /></BS>
    <B title="EmptyState"><EmptyState title="No health data yet" action={<Button>Connect health sources</Button>}
      body="Connect a source, or log a weight, and the last seven days appear here." /></B>
    {COACH_BLOCKS.map(([title, block]) => <B key={title} title={title}>{renderBlock(block as never, NO_COACH)}</B>)}
    <B title="Toast"><div><Toast>Logged 1 egg, 50 g, at 09:00.</Toast></div></B>
    <BS title="Thinking (components/ui/Thinking.tsx)" cls="flex flex-col gap-4 px-4 py-4"><Thinking label="Reading your photo…" />
      <div className="well inline-flex items-center gap-2 px-3 py-2"><Thinking label="Thinking" size="compact" /></div></BS>
    <BS title="KcalText — the shared .kcal colour"><p className="m-0 text-body-md text-charcoal">
      <KcalText text="537 kcal · 40P 52C 18F" /></p></BS>
    <BS title="Sheet — an anchored pop-up, not a bottom sheet"><Button variant="primary" className="self-start"
      onClick={() => setSheetOpen(true)}>Open a sheet</Button>
      {sheetOpen && <Sheet title="Edit meal" subtitle="Lunch" onClose={() => setSheetOpen(false)}>
        <p className="m-0 text-body-md text-charcoal">
          A pop-up card, anchored beside the button. No bottom placement, no drag handle.</p></Sheet>}</BS>
    <BS title="PlanComposer — the gooey + tab"><PlanComposer draft={draft} onDraft={setDraft} onSubmit={noop} onPhoto={noop}
      busy={false} /></BS>
    <BS title="Meal card swipe tray (MealCardActions)" cls="flex flex-col gap-4 px-4 py-4">{SWIPES.map(([rev, st]) => (
      <div key={st} className="flex flex-col gap-1"><span className="px-1 text-tiny text-muted">{st}</span>
        <MealCardActions label="Lunch" revealed={rev} onClear={noop} onDelete={noop} onToggle={noop}>
          <div className="surface flex min-h-16 items-center px-4" style={{ transform: `translateX(-${rev}px)` }}>
            <span className="text-body-md font-medium text-charcoal">Lunch · Chicken and rice</span></div>
        </MealCardActions></div>))}</BS>
    <BS title="PhotoResult — a plate"><PhotoResult result={PLATE} label="Lunch" targetKcal={520} busy={false} logging={null}
      onLogPlate={noop} onPick={noop} /></BS>
    <BS title="PhotoResult — a menu"><PhotoResult result={MENU} label="Dinner" targetKcal={650} busy={false} logging={null}
      onLogPlate={noop} onPick={noop} /></BS>
    <BS title="DocumentPlan"><DocumentPlan result={DOC_PLAN} label="Breakfast" busy={false} placing={false} onUse={noop} /></BS>
    <BS title="Water (WaterLiquid)" cls="flex gap-3 px-4 py-4">{[0, 0.5, 0.9].map((level) => (
      <div key={level} className="relative h-28 w-20 overflow-hidden rounded-2xl border border-hairline bg-field">
        <WaterLiquid level={level} tilt={noTilt} animate={false} /></div>))}</BS>
    <BS title="Cup (CupSlot)" cls="flex flex-wrap gap-3 px-4 py-4">
      {CUPS.map((w) => <CupSlot key={w.cups} water={w} onAddCup={noop} onSetCups={noop} />)}<CupSlot /></BS>
    <BS title="New colour tokens (orange-warm, sage, field)" cls="flex flex-wrap gap-2 px-4 py-4">{TOKENS.map(([cls, label]) => (
      <span key={label} className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-tiny text-charcoal ${cls}`}>
        {label}</span>))}</BS><CardsSection /></GalleryMain>; }
