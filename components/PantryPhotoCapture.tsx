"use client";

import { useRef, useState } from "react";
import PhotoCapture from "@/components/PhotoCapture";
import PhotoPrivacyNotice from "@/components/ui/PhotoPrivacyNotice";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import PantryLevelChips from "@/components/shopping/PantryLevelChips";
import { accountHandle } from "@/lib/device/account";
import { setFullGrams, type PantryLevelKey } from "@/lib/shopping/pantry-levels";
import { confirmPantryPhoto, draftPantryPhoto, uploadPantryPhoto, PantryPhotoError, type FailedPantryPhotoItem } from "@/lib/shopping/pantry-photo-client";
import type { PantryItem } from "@/lib/shopping/types";

type DraftItem = { id: string; name: string; grams: string; fullGrams: number | null; level: PantryLevelKey | null };
type Phase = "closed" | "start" | "reading" | "draft" | "saving" | "done";

const MAX_ITEMS = 40;
const MAX_NAME_LENGTH = 160;
const CONFIRM_BODY_MAX_BYTES = 48 * 1024;
const toDraft = (names: readonly string[]): DraftItem[] => names.map((name) => ({ id: crypto.randomUUID(), name, grams: "", fullGrams: null, level: null }));
const parseGrams = (raw: string): number | null => {
  const t = raw.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.max(0, n) : null;
};

export default function PantryPhotoCapture({ onConfirmed, initialOpen = false, onClose }: {
  onConfirmed: (items: PantryItem[]) => void; initialOpen?: boolean; onClose?: () => void;
}) {
  const [phase, setPhase] = useState<Phase>(initialOpen ? "start" : "closed");
  const [items, setItems] = useState<DraftItem[]>([]);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<FailedPantryPhotoItem[]>([]);
  const [written, setWritten] = useState<PantryItem[]>([]);
  const gramsRefs = useRef(new Map<string, HTMLInputElement>());
  const attempted = useRef<{ requestId: string; payload: string } | null>(null);
  const keepable = items.filter((item) => item.name.trim().length > 0);
  const patchItem = (id: string, patch: Partial<DraftItem>) => setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  const finishClose = () => { setPhase("closed"); onClose?.(); };

  async function onPhoto(photo: Blob) {
    setPhase("reading"); setError(null);
    try {
      const h = accountHandle();
      const names = await draftPantryPhoto(h, await uploadPantryPhoto(h, photo));
      setItems(toDraft(names.slice(0, MAX_ITEMS))); attempted.current = null; setPhase("draft");
    } catch (e) { setError(e instanceof PantryPhotoError ? e.message : "Couldn’t read that photo. Try again."); setPhase("start"); }
  }

  function addItem() {
    const name = newName.trim().slice(0, MAX_NAME_LENGTH);
    if (!name || items.length >= MAX_ITEMS) return;
    setItems((prev) => [...prev, ...toDraft([name])]); setNewName("");
  }

  async function onConfirm() {
    if (!keepable.length) return;
    const payload = keepable.map((i) => ({ name: i.name.trim(), grams: parseGrams(i.grams) }));
    const payloadKey = JSON.stringify(payload);
    const requestId = attempted.current?.payload === payloadKey ? attempted.current.requestId : crypto.randomUUID();
    if (new TextEncoder().encode(JSON.stringify({ requestId, items: payload })).length > CONFIRM_BODY_MAX_BYTES) {
      setError("That’s too many items, or some names are too long. Remove a few and try again."); return;
    }
    attempted.current = { requestId, payload: payloadKey };
    setPhase("saving"); setError(null);
    try {
      const h = accountHandle();
      const result = await confirmPantryPhoto(h, requestId, payload);
      const baselines = new Map(keepable.filter((i) => i.fullGrams && i.fullGrams > 0).map((i) => [i.name.trim().toLowerCase(), i.fullGrams!]));
      for (const saved of result.items) { const b = baselines.get(saved.name.trim().toLowerCase()); if (b) setFullGrams(h, saved.id, b); }
      setWritten(result.items); setFailed(result.failed); onConfirmed(result.items); setPhase("done");
    } catch (e) { setError(e instanceof PantryPhotoError ? e.message : "Couldn’t save those. Try again."); setPhase("draft"); }
  }

  if (phase === "closed") {
    return <Button variant="tertiary" size="sm" onClick={() => { setPhase("start"); setItems([]); setNewName(""); setError(null); setFailed([]); setWritten([]); attempted.current = null; }}>Add from a photo</Button>;
  }

  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-hairline p-3">
      <PhotoPrivacyNotice />
      {phase === "start" && <>
        <PhotoCapture label="Photograph your pantry" busy={false} onReady={(photo) => void onPhoto(photo)} />
        <Button variant="tertiary" size="sm" onClick={finishClose}>Cancel</Button>
      </>}
      {phase === "reading" && <p role="status" className="m-0 text-tiny text-muted">Reading what’s in the photo…</p>}
      {(phase === "draft" || phase === "saving") && (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-caption font-medium text-charcoal">Is this right?</p>
          <ul className="shop-divided-list m-0 flex list-none flex-col gap-3 p-0">
            {items.map((item, i) => (
              <li key={item.id} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <input value={item.name} onChange={(e) => patchItem(item.id, { name: e.target.value })} maxLength={MAX_NAME_LENGTH}
                    aria-label={`Item ${i + 1} name`} className="well min-h-11 flex-1 px-3 text-caption text-charcoal" />
                  <input ref={(el) => { if (el) gramsRefs.current.set(item.id, el); else gramsRefs.current.delete(item.id); }}
                    value={item.grams} onChange={(e) => patchItem(item.id, { grams: e.target.value, level: null })}
                    inputMode="numeric" placeholder="g" aria-label={`Item ${i + 1} weight in grams, optional`}
                    className="well min-h-11 w-16 px-2 text-caption text-charcoal" />
                  <button type="button" aria-label={`Remove item ${i + 1}${item.name.trim() ? `, ${item.name.trim()}` : ""}`}
                    onClick={() => setItems((p) => p.filter((x) => x.id !== item.id))}
                    className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted">×</button>
                </div>
                <PantryLevelChips itemName={item.name.trim() || `Item ${i + 1}`} grams={parseGrams(item.grams)} fullGrams={item.fullGrams}
                  selectedLevel={item.level} disabled={phase === "saving"}
                  onSelectLevel={(level, g, fg) => patchItem(item.id, { grams: String(g), fullGrams: fg, level })}
                  onFocusCustom={() => gramsRefs.current.get(item.id)?.focus()} />
              </li>
            ))}
            {items.length === 0 && <li className="text-tiny text-muted">Nothing recognised. Add what you have below.</li>}
          </ul>
          {items.length >= MAX_ITEMS ? <p className="m-0 text-tiny text-muted">Up to {MAX_ITEMS} items at a time.</p> : (
            <div className="flex items-center gap-2">
              <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={MAX_NAME_LENGTH}
                placeholder="Add an item" aria-label="Add an item" className="well min-h-11 flex-1 px-3 text-caption text-charcoal"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addItem(); } }} />
              <Button variant="tertiary" size="sm" onClick={addItem}>Add</Button>
            </div>
          )}
          <Button variant="primary" status={phase === "saving" ? "pending" : undefined} disabled={!keepable.length} onClick={() => void onConfirm()}>Confirm</Button>
        </div>
      )}
      {phase === "done" && (
        <div className="flex flex-col gap-2">
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-caption">
            {written.map((item) => <li key={item.id} className="flex flex-col gap-0.5"><span>{item.name}</span><RuleMark mark={item.ruleMark} className="flex-wrap" /></li>)}
          </ul>
          {failed.length > 0 && <Notice tone="attention" title={`${failed.length} ${failed.length === 1 ? "item" : "items"} didn’t save`}>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-tiny">{failed.map((f) => <li key={f.name}>{f.name}: {f.message}</li>)}</ul>
          </Notice>}
          <Button variant="tertiary" size="sm" onClick={finishClose}>Done</Button>
        </div>
      )}
      {error && <Notice tone="error" title={error} />}
    </div>
  );
}
