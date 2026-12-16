"use client";

import Sheet from "@/components/Sheet";
import PantryPhotoCapture from "@/components/PantryPhotoCapture";
import type { PantryItem } from "@/lib/shopping/types";

export type PantryPhotoSheetProps = {
  onConfirmed: (items: PantryItem[]) => void;
  onClose: () => void;
};

/**
 * Lazy-loaded sheet for pantry photo capture and partial level review (Blueprint §3.3, §3.4).
 */
export default function PantryPhotoSheet({ onConfirmed, onClose }: PantryPhotoSheetProps) {
  return (
    <Sheet
      title="Snap your pantry"
      subtitle="Review every item and amount before anything is saved."
      onClose={onClose}
    >
      <PantryPhotoCapture initialOpen onConfirmed={onConfirmed} onClose={onClose} />
    </Sheet>
  );
}
