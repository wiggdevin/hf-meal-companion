"use client";

import Sheet from "@/components/Sheet";
import NearbyLunchPanel from "@/components/shopping/NearbyLunchPanel";

export type NearbyLunchSheetProps = {
  onClose: () => void;
};

/**
 * Lazy-loaded sheet for NearbyLunchPanel, launched from the Stores tab (Blueprint §3.2).
 */
export default function NearbyLunchSheet({ onClose }: NearbyLunchSheetProps) {
  return (
    <Sheet
      title="Lunch nearby"
      subtitle="Use your home or travel area to check quick lunch spots."
      onClose={onClose}
    >
      <NearbyLunchPanel />
    </Sheet>
  );
}
