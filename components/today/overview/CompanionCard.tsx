"use client";

import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { DisclosureChevron, DisclosurePanel } from "@/components/ui/Disclosure";
import AwardsButton from "@/components/today/care/AwardsButton";
import CareLayer from "@/components/today/care/CareLayer";
import { useCare } from "@/components/today/care/useCare";
import SproutStage, { SproutFigure, type Glance } from "@/components/today/island/Sprout";
import { MASCOTS, type MascotKey } from "@/components/today/island/mascots";
import { wellPet } from "@/components/today/island/well-pet";
import PondScene from "@/components/today/scene/PondScene";
import type { OverviewData } from "@/components/today/overview/types";
import type { PetState } from "@/lib/today/pet-mood";
import styles from "@/components/today/overview/CompanionCard.module.css";

export type CompanionPreview = { hour: number; open?: boolean; pond?: boolean };

/** Collapsible Overview companion row with stage, pond view, awards list, and Seeds/care overlay. */
export default function CompanionCard({ data, mascot, active, onHide, preview }: {
  data: Pick<OverviewData, "targets" | "consumed" | "partial" | "water" | "when">;
  mascot: MascotKey; active: boolean; onHide?: () => void; preview?: CompanionPreview;
}) {
  const id = useId(), [open, setOpen] = useState(preview?.open ?? false), [pond, setPond] = useState(preview?.pond ?? false);
  const [glance, setGlance] = useState<Glance>(null), [hour, setHour] = useState<number | null>(preview?.hour ?? null);
  const [cheer, setCheer] = useState(false), [bounce, setBounce] = useState(0);
  const last = useRef({ kcal: data.consumed.kcal, when: data.when });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (preview?.hour !== undefined) return;
    const tick = () => { const n = new Date(); setHour(n.getHours() + n.getMinutes() / 60); };
    tick(); const t = setInterval(tick, 5 * 60_000); return () => clearInterval(t);
  }, [preview?.hour]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const before = last.current; last.current = { kcal: data.consumed.kcal, when: data.when };
    if (data.when !== "today" || before.when !== "today" || data.consumed.kcal <= before.kcal) return;
    setCheer(true); setBounce((c) => c + 1); clearTimeout(timer.current);
    timer.current = setTimeout(() => setCheer(false), 2600);
  }, [data.consumed.kcal, data.when]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (!active && !preview) setPond(false); }, [active, preview]);

  const name = MASCOTS[mascot].name, careOn = active && data.when === "today" && !preview, care = useCare(careOn);
  const targets = data.targets, shownPond = pond && open && targets !== null;
  const pet: PetState = targets
    ? wellPet({ targets, consumed: data.consumed, partial: data.partial,
      water: data.water ? { cups: data.water.cups, goal: data.water.goal } : undefined }, hour, data.when, cheer, mascot)
    : { mood: "content", vitality: null, line: `${name} is here with you.` };

  return <CardFrame size="sm" as="section" aria-label={name}>
    <button type="button" className={`tap ${styles.row}`} aria-expanded={open}
      aria-controls={open ? `${id}-panel` : undefined} aria-describedby={`${id}-line`}
      aria-label={`${name}: ${pet.mood}. ${open ? "Close" : "Open"}`}
      onClick={() => { setOpen((was) => !was); setPond(false); }}>
      <span className={styles.figure} data-mood={pet.mood}>
        <SproutFigure mascot={mascot} mood={pet.mood} size={40} breathe={false} shadow={false} />
      </span>
      <span className={styles.words}>
        <span className={`text-body font-semibold text-charcoal ${styles.name}`}>{name}</span>
        <span id={`${id}-line`} className={`text-caption text-muted ${styles.line}`}>{pet.line}</span>
      </span>
      {care.shop && <span className={`text-caption ${styles.seeds}`} data-testid="companion-seeds">
        {`Seeds ${care.shop.state.balance.toLocaleString("en-US")}`}
      </span>}
      <DisclosureChevron open={open} />
    </button>
    <DisclosurePanel id={`${id}-panel`} open={open} keepMounted={false}>
      <div className={styles.open}>
        <div className={`matte ${styles.stage}`} data-pond={shownPond || undefined}
          onPointerDown={(e) => setGlance({ x: e.clientX, key: e.timeStamp })}>
          {shownPond && targets
            ? <PondScene data={{ targets, consumed: data.consumed, partial: data.partial, water: data.water }} pet={pet}
              paused={!active} cheer={bounce} />
            : <SproutStage state={pet} glance={glance} bounce={bounce} when={data.when} mascot={mascot} />}
          {!preview && <CareLayer active={careOn && open && !shownPond} care={care} modalAt="screen" />}
        </div>
        <div className={styles.actions}>
          <div className="flex flex-wrap gap-2">
            {targets && <Button variant="secondary" size="sm" onClick={() => setPond((was) => !was)}>
              {shownPond ? "Back" : "Visit the pond"}
            </Button>}
            {!preview && <AwardsButton />}
          </div>
          {onHide && <button type="button" className={`tap text-caption text-muted ${styles.hide}`}
            onClick={onHide}>{`Hide ${name}`}</button>}
        </div>
      </div>
    </DisclosurePanel>
  </CardFrame>;
}
