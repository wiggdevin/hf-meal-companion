import dynamic from "next/dynamic";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { lazySheet } from "@/components/ui/lazy-sheet";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import type { ResolvedSlot, SlotId, SlotOverride, Store } from "@/lib/types";

type Sheets = typeof import("@/app/_today/sheets");
const from = <K extends keyof Sheets>(name: K) => () => import("@/app/_today/sheets").then((all) => ({ default: all[name] }));
export const EditSlotSheet = lazySheet(from("EditSlotSheet"), "Edit meal");
export const PlanSheet = lazySheet(() => import("@/components/PlanSheet"), "Plan meal");
export const MealSwapSheet = lazySheet(from("MealSwapSheet"), "Swap meal");
export const LogFoodSheet = lazySheet(from("LogFoodSheet"), "Log what you ate");
export const NoteSheet = lazySheet(from("NoteSheet"), "Meal note");
export const AddFoodSheet = lazySheet(() => import("@/components/AddFoodSheet"), "Add a food");
export const SwapSheet = lazySheet(from("SwapSheet"), "Swap meal");
export const BarcodeScanSheet = lazySheet(() => import("@/components/BarcodeScanSheet"), "Scan a barcode");
export const ScanConfirmSheet = lazySheet(from("ScanConfirmSheet"), "Scanned food");
export const ScanReadySheet = lazySheet(from("ScanReadySheet"), "Scan a barcode");
export const CaptureSheet = lazySheet(() => import("@/components/CaptureSheet"), "Log meal");
export const RecipeEatenConfirm = lazySheet(() => import("@/components/RecipeEatenConfirm"), "Log recipe");
export const NutrientBreakdown = dynamic(from("NutrientBreakdown"), { ssr: false });
export const LAZY_SHEETS = [EditSlotSheet, PlanSheet, MealSwapSheet, LogFoodSheet, NoteSheet];

export type MealUndo = { account: AccountHandle; date: string; slot: SlotId; before: SlotOverride | undefined; applied: SlotOverride };
export type NoteUndo = { account: AccountHandle; date: string; id: string; before: string; after: string };

export const fmtQty = (n: number): string => Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
export const timeToMinutes = (time: string): number => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
export const sameAccount = (a: AccountHandle | null): boolean => {
  const cur = currentAccountOrNull();
  return cur?.epoch === a?.epoch && cur?.userId === a?.userId;
};
export const dayLabel = (iso: string, today: string): string =>
  addDays(today, -1) === iso ? "yesterday" : new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" });

export function withoutSlotOverride(store: Store, date: string, slot: SlotId): Store {
  const day = store.days[date];
  if (!day?.itemOverrides?.[slot]) return store;
  const itemOverrides = { ...day.itemOverrides };
  delete itemOverrides[slot];
  return { ...store, days: { ...store.days, [date]: { ...day, itemOverrides } } };
}

export function computeSlotFocus(slots: ResolvedSlot[], isToday: boolean, nowM: number) {
  let currentSlotId: SlotId | null = null;
  if (isToday) for (const s of slots) if (timeToMinutes(s.time) <= nowM) currentSlotId = s.slot;
  let focusSlotId: SlotId | null = null;
  let focusLabel: "Now" | "Next" = "Next";
  if (isToday) {
    const idx = slots.findIndex((s) => s.slot === currentSlotId);
    const focus = slots.find((s, i) => i >= idx && !s.eaten);
    if (focus) { focusSlotId = focus.slot; focusLabel = focus.slot === currentSlotId ? "Now" : "Next"; }
  }
  return { currentSlotId, focusSlotId, focusLabel };
}

export function ShellSkeleton() {
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <div className="h-10 w-40 rounded-full bg-fog" /><div className="h-80 rounded-[32px] bg-fog" />
    <div className="flex flex-col gap-3">
      <div className="h-[72px] rounded-[32px] bg-fog" />
      <div className="h-28 rounded-[32px] bg-fog" /><div className="h-28 rounded-[32px] bg-fog" />
    </div>
  </main>;
}

export function onWindowEvents(events: [string, () => void][]): () => void {
  for (const [name, fn] of events) window.addEventListener(name, fn);
  return () => { for (const [name, fn] of events) window.removeEventListener(name, fn); };
}
