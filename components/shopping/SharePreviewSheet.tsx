"use client";
import { useId, useState } from "react";
import { Copy, Share } from "lucide-react";
import Sheet from "@/components/Sheet";
import { ChipGroup } from "@/components/shopping/shared";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { Aisle } from "@/lib/foods/aisle";
import { EXPORT_FORMAT_OPTIONS, exportShoppingList, type ExportFormat } from "@/lib/shopping/export-roundtrip";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

export type SharePreviewSheetProps = {
  title: string; lines: readonly ShoppingLine[];
  stores: readonly Pick<SavedStore, "placeId" | "name">[];
  overrides?: ReadonlyMap<string, Aisle>; onClose: () => void;
};

/** Previews exact export text before copying or sharing, keeping rule marks and notes opt-in. */
export default function SharePreviewSheet({ title, lines, stores, overrides, onClose }: SharePreviewSheetProps) {
  const [format, setFormat] = useState<ExportFormat>("text");
  const [includeRuleMarks, setIncludeRuleMarks] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const hasMarks = lines.some((l) => Boolean(l.ruleMark));
  const hasNotes = lines.some((l) => Boolean(l.note));
  const text = exportShoppingList(title, lines, format, {
    stores, overrides, includeRuleMarks, includeNotes: format !== "text" && includeNotes,
  });
  const parts = [
    "item names", "quantities with units and pack counts",
    ...(format !== "text" ? ["aisles"] : []),
    ...(stores.length > 0 && lines.some((l) => Boolean(l.storePlaceId)) ? ["store groups"] : []),
    ...(lines.some((l) => l.checked) ? ["checked items"] : []),
    ...(format === "text" && includeRuleMarks && hasMarks ? ["food-rule marks"] : []),
    ...(format !== "text" && includeNotes && hasNotes ? ["item notes"] : []),
  ];
  const included = parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  const excluded = format === "text" && includeRuleMarks && hasMarks ? ", and item notes."
    : format !== "text" && includeNotes && hasNotes ? ", and diet or allergy marks." : ", diet or allergy marks, and item notes.";

  async function copyText() {
    setError(null);
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) throw new Error("Clipboard is not available.");
      await navigator.clipboard.writeText(text); setCopyState("success");
    } catch { setCopyState("error"); setError("Could not copy the list."); }
  }
  async function shareText() {
    setError(null);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try { await navigator.share({ title, text }); onClose(); return; }
      catch (c) { if ((c as { name?: string })?.name === "AbortError") return; }
    }
    await copyText();
  }
  const toggle = (key: string, checked: boolean, set: (v: boolean) => void, label: string) => (
    <label htmlFor={`${id}-${key}`}
      className="tap well flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-caption text-charcoal">
      <input id={`${id}-${key}`} type="checkbox" checked={checked} className="h-5 w-5 shrink-0"
        onChange={(e) => { set(e.target.checked); setCopyState("idle"); }} />
      <span className="min-w-0 break-words">{label}</span>
    </label>
  );

  return <Sheet title="Share list" subtitle="Review the exact text before it leaves the app." onClose={onClose}
    footer={<div className="flex flex-wrap gap-2">
      <Button variant="primary" size="md" className="flex-1" leading={<Share size={18} aria-hidden="true" />}
        onClick={() => void shareText()}>Share</Button>
      <Button variant="secondary" size="md" className="flex-1" leading={<Copy size={18} aria-hidden="true" />}
        status={copyState} confirmLabel="Copied" errorLabel="Try again" onClick={() => void copyText()}>Copy</Button></div>}>
    <div className="flex flex-col gap-3">{error && <Notice tone="error" title={error} />}
      <ChipGroup label="Export format" options={EXPORT_FORMAT_OPTIONS} selected={(v) => format === v}
        onPick={(v) => { setFormat(v); setCopyState("idle"); }} />
      <div className="flex flex-col gap-1"><p className="m-0 text-caption text-charcoal">Includes {included}.</p>
        <p className="m-0 text-tiny text-muted">Leaves out your account details, targets, health data{excluded}</p></div>
      {format === "text" && hasMarks && toggle("marks", includeRuleMarks, setIncludeRuleMarks,
        "Include food-rule marks (may reveal diet or allergy rules)")}
      {format !== "text" && hasNotes && toggle("notes", includeNotes, setIncludeNotes,
        `Include item notes in ${format.toUpperCase()} export`)}
      <div className="flex flex-col gap-1.5"><p className="m-0 text-overline uppercase text-muted">Exact text</p>
        <pre aria-label="Shared list preview"
          className="well m-0 whitespace-pre-wrap break-words rounded-2xl p-3 font-sans text-caption text-charcoal">{text}</pre></div>
    </div></Sheet>;
}
