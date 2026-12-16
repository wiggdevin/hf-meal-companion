"use client";

import Sheet from "@/components/Sheet";
import PickList from "@/components/shopping/PickList";
import type { Aisle } from "@/lib/foods/aisle";
import type { ShoppingLine } from "@/lib/shopping/types";

export type PickSheetProps = {
  lines: readonly ShoppingLine[];
  overrides?: ReadonlyMap<string, Aisle>;
  onAdd: (names: string[]) => Promise<void>;
  onRemove: (line: ShoppingLine) => Promise<void>;
  onClose: () => void;
};

/**
 * Lazy-loaded sheet holding "Pick from your foods" (Blueprint §3.2, §3.3).
 */
export default function PickSheet({ lines, overrides, onAdd, onRemove, onClose }: PickSheetProps) {
  return (
    <Sheet
      title="Pick from your foods"
      subtitle="Tap your favorites and regulars to add or remove them."
      onClose={onClose}
    >
      <PickList lines={lines} overrides={overrides} onAdd={onAdd} onRemove={onRemove} />
    </Sheet>
  );
}
