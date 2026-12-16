"use client";

import Sheet from "@/components/Sheet";
import BatchPrep from "@/components/shopping/BatchPrep";
import CookFromHave from "@/components/shopping/CookFromHave";
import type { RecipeCatalogReader } from "@/lib/recipe-catalog-client";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";

export type IdeasSheetProps = {
  lines: readonly ShoppingLine[];
  pantry: readonly PantryItem[];
  today: string;
  onAddMissing: (names: string[]) => Promise<void>;
  search?: RecipeCatalogReader;
  onClose: () => void;
};

/**
 * Lazy-loaded sheet for "Ideas from what you have" on the Plan tab (Blueprint §3.2, §3.3).
 * Holds CookFromHave and BatchPrep so Plan stays at <= 2 primary cards.
 */
export default function IdeasSheet({
  lines,
  pantry,
  today,
  onAddMissing,
  search,
  onClose,
}: IdeasSheetProps) {
  return (
    <Sheet
      title="Ideas from what you have"
      subtitle="Cook with what is already in your pantry or batch prep for the week."
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <CookFromHave
          lines={lines}
          pantry={pantry}
          today={today}
          active
          onAddMissing={onAddMissing}
          search={search}
        />
        <BatchPrep
          lines={lines}
          pantry={pantry}
          today={today}
          active
          onAddMissing={onAddMissing}
          search={search}
        />
      </div>
    </Sheet>
  );
}
