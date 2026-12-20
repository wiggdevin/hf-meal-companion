"use client";
import type { ReactNode, RefObject } from "react";
import Sheet from "@/components/Sheet";
import ShoppingControls from "@/components/ShoppingControls";
import ShoppingIngredientPicker from "@/components/ShoppingIngredientPicker";
import ShoppingPreview, { type ShoppingPreviewData } from "@/components/ShoppingPreview";
import Notice from "@/components/ui/Notice";
import type { ShoppingDraft } from "@/lib/shopping/contracts";
import type { IngredientIdentity, PantryItem, ShoppingLine } from "@/lib/shopping/types";

export type PlanSheetProps = {
  draft: ShoppingDraft; onDraftChange: (next: ShoppingDraft) => void; storeNotes: string;
  onStoreNotesChange?: (value: string) => void; lines: ShoppingLine[]; pantry: PantryItem[];
  basket: IngredientIdentity[]; onBasketChange: (next: IngredientIdentity[]) => void;
  preview: ShoppingPreviewData | null; onPreview: () => void; onCancelPreview: () => void;
  onAccepted: () => void; busy: boolean; error: string | null; planNotice?: ReactNode;
  resultRef: RefObject<HTMLDivElement | null>; onClose: () => void;
};

/** Sheet holding meal-plan controls, ingredient picker, and grocery preview. */
export default function PlanSheet({
  draft, onDraftChange, storeNotes, onStoreNotesChange, lines, pantry, basket, onBasketChange,
  preview, onPreview, onCancelPreview, onAccepted, busy, error, planNotice, resultRef, onClose,
}: PlanSheetProps) {
  const confirmed = pantry.filter((i) => i.confirmedGrams !== null && i.confirmedGrams > 0).map((i) => i.identity);
  return (
    <Sheet title="Customize meal plan" subtitle="Adjust dates, meals, and ingredients, then preview changes before saving." onClose={onClose}>
      <div className="flex flex-col gap-4">
        {planNotice}
        <ShoppingControls storeNotes={storeNotes} onStoreNotesChange={onStoreNotesChange}
          draft={draft} onChange={onDraftChange} onPreview={onPreview} busy={busy} />
        <ShoppingIngredientPicker lines={lines} pantry={pantry} selected={basket} onChange={onBasketChange} />
        <div ref={resultRef} tabIndex={-1} className="flex flex-col gap-4 outline-none">
          {preview && <ShoppingPreview current={lines} basket={basket} preview={preview} onCancel={onCancelPreview}
            confirmedPantry={confirmed} onAccepted={() => { onAccepted(); onClose(); }} />}
          {error && <Notice tone="error" title={error} />}
        </div>
      </div>
    </Sheet>
  );
}
