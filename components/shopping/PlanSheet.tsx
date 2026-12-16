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
  draft: ShoppingDraft;
  onDraftChange: (next: ShoppingDraft) => void;
  storeNotes: string;
  onStoreNotesChange?: (value: string) => void;
  lines: ShoppingLine[];
  pantry: PantryItem[];
  basket: IngredientIdentity[];
  onBasketChange: (next: IngredientIdentity[]) => void;
  preview: ShoppingPreviewData | null;
  onPreview: () => void;
  onCancelPreview: () => void;
  onAccepted: () => void;
  busy: boolean;
  error: string | null;
  planNotice?: ReactNode;
  resultRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
};

/**
 * Manual meal-plan & grocery-preview sheet, keeping ShoppingControls, ShoppingIngredientPicker,
 * and ShoppingPreview off the Plan tab's 2-card canvas (Blueprint §3.2).
 */
export default function PlanSheet({
  draft,
  onDraftChange,
  storeNotes,
  onStoreNotesChange,
  lines,
  pantry,
  basket,
  onBasketChange,
  preview,
  onPreview,
  onCancelPreview,
  onAccepted,
  busy,
  error,
  planNotice,
  resultRef,
  onClose,
}: PlanSheetProps) {
  return (
    <Sheet
      title="Customize meal plan"
      subtitle="Adjust dates, meals, and ingredients, then preview changes before saving."
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        {planNotice}
        <ShoppingControls
          storeNotes={storeNotes}
          onStoreNotesChange={onStoreNotesChange}
          draft={draft}
          onChange={onDraftChange}
          onPreview={onPreview}
          busy={busy}
        />
        <ShoppingIngredientPicker
          lines={lines}
          pantry={pantry}
          selected={basket}
          onChange={onBasketChange}
        />
        <div ref={resultRef} tabIndex={-1} className="flex flex-col gap-4 outline-none">
          {preview && (
            <ShoppingPreview
              current={lines}
              basket={basket}
              confirmedPantry={pantry
                .filter((item) => item.confirmedGrams !== null && item.confirmedGrams > 0)
                .map((item) => item.identity)}
              preview={preview}
              onCancel={onCancelPreview}
              onAccepted={() => {
                onAccepted();
                onClose();
              }}
            />
          )}
          {error && <Notice tone="error" title={error} />}
        </div>
      </div>
    </Sheet>
  );
}
