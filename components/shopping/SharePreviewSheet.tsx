"use client";

import { useId, useState } from "react";
import { Copy, Share } from "lucide-react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Notice from "@/components/ui/Notice";
import type { Aisle } from "@/lib/foods/aisle";
import {
  EXPORT_FORMAT_OPTIONS,
  exportShoppingList,
  type ExportFormat,
} from "@/lib/shopping/export-roundtrip";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

export type SharePreviewSheetProps = {
  title: string;
  lines: readonly ShoppingLine[];
  stores: readonly Pick<SavedStore, "placeId" | "name">[];
  overrides?: ReadonlyMap<string, Aisle>;
  onClose: () => void;
};

/**
 * Share preview sheet (JADOS 04a / JD-011): shows the exact plain text before anything leaves the
 * app, explains in plain words what is included and left out, and keeps food-rule marks off unless
 * the person turns them on.
 */
export default function SharePreviewSheet({
  title,
  lines,
  stores,
  overrides,
  onClose,
}: SharePreviewSheetProps) {
  const [format, setFormat] = useState<ExportFormat>("text");
  const [includeRuleMarks, setIncludeRuleMarks] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "success" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const toggleId = useId();
  const notesToggleId = useId();

  const hasStoreGroups = stores.length > 0 && lines.some((line) => Boolean(line.storePlaceId));
  const hasChecked = lines.some((line) => line.checked);
  const hasRuleMarks = lines.some((line) => Boolean(line.ruleMark));
  const hasNotes = lines.some((line) => Boolean(line.note));
  const text = exportShoppingList(title, lines, format, {
    stores,
    overrides,
    includeRuleMarks,
    includeNotes: format !== "text" && includeNotes,
  });

  const includedParts = [
    "item names",
    "quantities with units and pack counts",
    ...(format !== "text" ? ["aisles"] : []),
    ...(hasStoreGroups ? ["store groups"] : []),
    ...(hasChecked ? ["checked items"] : []),
    ...(format === "text" && includeRuleMarks && hasRuleMarks ? ["food-rule marks"] : []),
    ...(format !== "text" && includeNotes && hasNotes ? ["item notes"] : []),
  ];
  const includedSentence =
    includedParts.length === 2
      ? `${includedParts[0]} and ${includedParts[1]}`
      : `${includedParts.slice(0, -1).join(", ")} and ${includedParts.at(-1)}`;

  async function copyText(): Promise<boolean> {
    setError(null);
    try {
      if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
        throw new Error("Clipboard is not available.");
      }
      await navigator.clipboard.writeText(text);
      setCopyState("success");
      return true;
    } catch {
      setCopyState("error");
      setError("Could not copy the list.");
      return false;
    }
  }

  async function shareText() {
    setError(null);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text });
        onClose();
        return;
      } catch (cause) {
        if ((cause as { name?: string })?.name === "AbortError") return;
      }
    }
    await copyText();
  }

  return (
    <Sheet
      title="Share list"
      subtitle="Review the exact text before it leaves the app."
      onClose={onClose}
      footer={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            size="md"
            className="flex-1"
            leading={<Share size={18} aria-hidden="true" />}
            onClick={() => void shareText()}
          >
            Share
          </Button>
          <Button
            variant="secondary"
            size="md"
            className="flex-1"
            leading={<Copy size={18} aria-hidden="true" />}
            status={copyState}
            confirmLabel="Copied"
            errorLabel="Try again"
            onClick={() => void copyText()}
          >
            Copy
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <Notice tone="error" title={error} />}

        <div className="pill-in flex flex-wrap gap-1" role="group" aria-label="Export format">
          {EXPORT_FORMAT_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              selected={format === option.value}
              onClick={() => {
                setFormat(option.value);
                setCopyState("idle");
              }}
            >
              {option.label}
            </Chip>
          ))}
        </div>

        <div className="flex flex-col gap-1">
          <p className="m-0 text-caption text-charcoal">
            Includes {includedSentence}.
          </p>
          <p className="m-0 text-tiny text-muted">
            Leaves out your account details, targets, health data
            {format === "text" && includeRuleMarks && hasRuleMarks
              ? ", and item notes."
              : format !== "text" && includeNotes && hasNotes
                ? ", and diet or allergy marks."
                : ", diet or allergy marks, and item notes."}
          </p>
        </div>

        {format === "text" && hasRuleMarks && (
          <label
            htmlFor={toggleId}
            className="tap well flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-caption text-charcoal"
          >
            <input
              id={toggleId}
              type="checkbox"
              checked={includeRuleMarks}
              onChange={(event) => {
                setIncludeRuleMarks(event.target.checked);
                setCopyState("idle");
              }}
              className="h-5 w-5 shrink-0"
            />
            <span className="min-w-0 break-words">
              Include food-rule marks (may reveal diet or allergy rules)
            </span>
          </label>
        )}

        {format !== "text" && hasNotes && (
          <label
            htmlFor={notesToggleId}
            className="tap well flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-caption text-charcoal"
          >
            <input
              id={notesToggleId}
              type="checkbox"
              checked={includeNotes}
              onChange={(event) => {
                setIncludeNotes(event.target.checked);
                setCopyState("idle");
              }}
              className="h-5 w-5 shrink-0"
            />
            <span className="min-w-0 break-words">
              Include item notes in {format.toUpperCase()} export
            </span>
          </label>
        )}

        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-overline uppercase text-muted">Exact text</p>
          <pre
            aria-label="Shared list preview"
            className="well m-0 whitespace-pre-wrap break-words rounded-2xl p-3 font-sans text-caption text-charcoal"
          >
            {text}
          </pre>
        </div>
      </div>
    </Sheet>
  );
}
