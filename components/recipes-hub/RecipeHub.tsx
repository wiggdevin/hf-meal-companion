"use client";
import { useEffect, useRef, useState } from "react";
import RecipeSheet from "@/components/RecipeSheet";
import { AttachedSheetHost } from "@/components/Sheet";
import PlanComposer from "@/components/plan/PlanComposer";
import HubAnswer, { hubApplyPrefix } from "@/components/recipes-hub/HubAnswer";
import RecipeCarousel from "@/components/recipes-hub/RecipeCarousel";
import { useHubAsk } from "@/components/recipes-hub/useHubAsk";
import { useHubDay } from "@/components/recipes-hub/useHubDay";
import { clearFlightOutcomesUnder, useFlying } from "@/components/single-flight";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { CloseIcon } from "@/components/ui/CloseButton";
import PhotoPrivacyNotice from "@/components/ui/PhotoPrivacyNotice";
import { currentAccountOrNull } from "@/lib/device/account";
import type { RecipeAccess } from "@/lib/recipe-access-client";
import { RECIPES_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { exampleAt, HUB_CHIPS, remainingLine, type HubChip } from "@/lib/recipes-hub/hub";

export type HubAccess = Pick<RecipeAccess, "enabled" | "loading"> & Partial<Pick<RecipeAccess, "unavailable" | "retry">>;
const AccessLine = ({ access }: { access: HubAccess }) => access.loading
  ? <p role="status" className="m-0 text-caption text-graphite">Checking recipe access…</p>
  : access.unavailable ? <div className="flex flex-wrap items-center gap-2">
    <p role="status" className="m-0 text-caption text-graphite">Recipe access could not be checked.</p>
    {access.retry && <button type="button" onClick={access.retry} className="tap min-h-11 text-caption underline">Retry</button>}
  </div>
    : <p role="status" className="m-0 text-caption text-graphite">{RECIPES_COMING_SOON} Ask below: ideas still fit your day.</p>;

/** Inline recipe hub: quick chips, swipeable catalog, coach composer, and answer body. */
export default function RecipeHub({ id, access, onClose, onSaved, embedded = false }: {
  id?: string; access: HubAccess; onClose: () => void; onSaved: () => void; embedded?: boolean;
}) {
  const day = useHubDay(); const ask = useHubAsk({ day, recipesOn: access.enabled });
  const [building, setBuilding] = useState(false); const [active, setActive] = useState<HubChip | null>(null);
  const [draft, setDraft] = useState(""); const [tick, setTick] = useState(0);
  const [opening] = useState(currentAccountOrNull); const hubAlive = useRef(true);
  useEffect(() => () => { hubAlive.current = false; clearFlightOutcomesUnder(hubApplyPrefix(opening?.userId)); }, [opening?.userId]);
  const saving = useFlying(hubApplyPrefix(opening?.userId));
  useEffect(() => {
    if (draft) return;
    const t = window.setInterval(() => setTick((v) => v + 1), 3500);
    return () => window.clearInterval(t);
  }, [draft]);

  const pick = (chip: HubChip) => {
    if (chip === "Build my own") { setActive(chip); setBuilding(true); return; }
    if (!ask.busy) { setBuilding(false); void ask.chip(chip).then((ok) => { if (ok) setActive(chip); }); }
  };
  const submit = () => {
    const q = draft.trim(); if (!q || ask.busy) return;
    setBuilding(false);
    void ask.send(q).then((ok) => { if (ok) { setActive(null); setDraft((c) => c.trim() === q ? "" : c); } });
  };
  const body = <>
    <p className="m-0 text-tiny text-muted">{remainingLine(day.remaining)}</p>
    <div role="group" aria-label="Quick actions" className="-m-1.5 flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain p-1.5">
      {HUB_CHIPS.map((c) => <Button key={c} aria-pressed={active === c} variant={active === c ? "primary" : "secondary"}
        disabled={ask.busy && c !== "Build my own"} onClick={() => pick(c)}>{c}</Button>)}
    </div>
    {building ? <AttachedSheetHost>
      <RecipeSheet onClose={() => { setBuilding(false); setActive(null); }} onSaved={() => { setBuilding(false); onSaved(); }} />
    </AttachedSheetHost> : <>
      {access.enabled ? <RecipeCarousel remaining={day.remaining} date={day.date} /> : !embedded && <AccessLine access={access} />}
      <PlanComposer draft={draft} onDraft={setDraft} onSubmit={submit} busy={ask.busy} upload
        onPhoto={(f) => { setBuilding(false); void ask.readPhoto(f); }} label="Ask about recipes" placeholder={exampleAt(tick)}
        hint="Ask for an idea, a portion, or tell me what you had. Snap a fridge, a dish or your plate."
        photoNotice={<PhotoPrivacyNotice />} />
      <HubAnswer ask={ask} day={day} sourceEpoch={opening?.epoch} hubAlive={hubAlive} />
    </>}
  </>;
  return <section id={id} data-card-group="true" aria-label="New recipe"
    className={embedded ? "flex min-w-0 flex-col gap-3" : "min-w-0 w-full scroll-mt-3"}>
    {embedded ? body : <CardFrame size="md" titleAs="h3" title="New recipe"
      aside={<Button variant="ghost" shape="circle" onClick={onClose} aria-label="Close" disabled={saving}
        className="-mr-2 -mt-1 text-muted"><CloseIcon /></Button>}>{body}</CardFrame>}
  </section>;
}
