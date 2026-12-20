"use client";

import Button from "@/components/ui/Button";
import { BeatNote, BeatQuestion } from "@/components/Onboarding/beats/BeatQuestion";
import { APP_NAME } from "@/lib/brand";

export default function MinorStop({ onBrowse, onChangeAge, busy = false }: {
  onBrowse: () => void; onChangeAge: () => void; busy?: boolean;
}) {
  return <div className="flex w-full flex-col gap-4" data-testid="minor-stop">
    <BeatQuestion>{APP_NAME}&rsquo;s plans are built for adults 18 and over.</BeatQuestion>
    <BeatNote>We won&rsquo;t build a calorie plan or a weight goal for you. You can still look around the app.</BeatNote>
    <Button variant="primary" size="lg" block disabled={busy} onClick={onBrowse}>Look around</Button>
    <Button variant="ghost" size="sm" className="min-h-11" onClick={onChangeAge}>I typed my age wrong</Button>
  </div>;
}
