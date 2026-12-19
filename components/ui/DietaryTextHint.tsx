"use client";
import Notice from "./Notice";

export type DietaryTextOffer = "rule_editor" | "plain_prefs";
const COPY: Record<DietaryTextOffer, { title: string; action: string }> = {
  rule_editor: { title: "This reads like a food rule — set it as a rule so it's always checked.", action: "Add it as a rule" },
  plain_prefs: { title: "We couldn't tell what you meant — try plain likes and dislikes instead.", action: "" },
};
export default function DietaryTextHint({ offer, onAddRule }: { offer: DietaryTextOffer | null; onAddRule?: () => void }) {
  if (!offer) return null;
  return <Notice tone="attention" title={COPY[offer].title}
    action={COPY[offer].action && onAddRule ? { label: COPY[offer].action, onClick: onAddRule } : undefined} />;
}
