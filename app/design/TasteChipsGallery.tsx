"use client";
import CoachActionCard from "@/components/CoachActionCard";
import TasteChipsCard from "@/components/coach/TasteChipsCard";
import type { CoachAction } from "@/lib/coach/actions";
import type { TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { GalleryBlock } from "@/app/design/gallery-ui";
const PROPOSAL: TasteChipsProposal = {
  kind: "taste_chips_proposal", v: 1, id: "gallery-proposal",
  dislikes: [{ key: "t:soft", label: "Soft textures", p: 0.93 }, { key: "f:mushroom", label: "Mushrooms", p: 0.88 }],
  cuisines: [{ key: "latin_american", label: "Mexican and Latin American", p: 0.86 }],
};
const ACTION = { kind: "confirm_taste_chips", actionId: "gallery-act-taste", flagged: [] } as unknown as CoachAction;
// Fixture seam: never let this gallery card hit live confirm/undo routes in a signed-in dev session.
const refuse = async () => ({ ok: false as const, reason: "refused" as const, status: 404,
  code: "unknown_proposal", message: "This is a fixture card — nothing here writes to a real account." });
const UNDOS = [["Undo list — a receipted confirm_taste_chips record", ["t:soft", "f:mushroom"], ["latin_american"], true],
  ["Undo list — incomplete (receipt not read)", [], [], false]] as const;
const CLS = "m-0 px-1 text-caption font-medium text-charcoal", noop = () => {};
export default function TasteChipsGallery() {
  return <div className="flex flex-col gap-8 p-4">
    <GalleryBlock title="Coach card — idle (nothing written yet)" titleClass={CLS}>
      <TasteChipsCard card={PROPOSAL} messageId="3f1b1a2c-0000-4000-8000-0000000000aa" confirm={refuse} undo={refuse} /></GalleryBlock>
    {UNDOS.map(([title, dislikes, cuisines, complete]) => <GalleryBlock key={title} title={title} titleClass={CLS}>
      <div className="px-3"><CoachActionCard action={ACTION} status="applied" canUndo={complete} onRetry={noop} onUndo={noop}
        server={{ createdAt: "2026-10-05T12:00:00Z", card: { type: "taste", kind: "confirm_taste_chips",
          title: "Taste preferences added", added: { dislikes: [...dislikes], cuisines: [...cuisines] }, complete } }} /></div>
    </GalleryBlock>)}</div>; }
