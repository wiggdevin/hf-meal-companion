"use client";
import Sheet from "@/components/Sheet";
import NearbyLunchPanel from "@/components/shopping/NearbyLunchPanel";

export type NearbyLunchSheetProps = { onClose: () => void };

export default function NearbyLunchSheet({ onClose }: NearbyLunchSheetProps) {
  return (
    <Sheet title="Lunch nearby" subtitle="Use your home or travel area to check quick lunch spots." onClose={onClose}>
      <NearbyLunchPanel />
    </Sheet>
  );
}
