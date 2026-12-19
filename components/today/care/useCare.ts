"use client";

import { useCallback, useEffect, useState } from "react";
import { awardByKey } from "@/components/today/care/awards";
import type { CareNote } from "@/components/today/care/CareNotes";
import { readCareMessages, readCareShop, type CareMessageRow, type CareShopSnapshot } from "@/components/today/care/care-api";

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** Maps a server care message row to a renderable CareNote, or null when unsupported. */
export function noteOf(message: CareMessageRow): CareNote | null {
  const p = (message.payload && typeof message.payload === "object" ? message.payload : {}) as Record<string, unknown>;
  const at = Date.parse(message.createdAt) || undefined, id = message.id;
  if (message.type === "accolade") {
    const award = text(p.key) ? awardByKey(p.key as string) : undefined;
    return award ? { id, type: "accolade", award, at } : null;
  }
  const body = text(p.text), title = text(p.title);
  if ((message.type === "tip" || message.type === "shop") && title && body) return { id, type: message.type, title, text: body, at };
  if ((message.type === "observation" || message.type === "system") && body) return { id, type: message.type, text: body, at };
  if (message.type === "streak" && body && Array.isArray(p.days) && p.days.length === 7 && p.days.every((d) => typeof d === "boolean")) {
    return { id, type: "streak", text: body, days: p.days as boolean[], at };
  }
  return null;
}

export type CareData = {
  shop: CareShopSnapshot | null; notes: CareNote[]; refresh: () => void;
  setShop: (next: CareShopSnapshot) => void; drop: (id: string) => void;
};

/** Reads Seeds shop and care inbox while `active`; clears on close so reopens never flash stale state. */
export function useCare(active: boolean): CareData {
  const [shop, setShop] = useState<CareShopSnapshot | null>(null);
  const [notes, setNotes] = useState<CareNote[]>([]);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void readCareShop().then((ans) => { if (live && ans !== "failed") setShop(ans); });
    if (reads === 0) void readCareMessages().then((ans) => {
      if (live) setNotes(ans === "failed" ? [] : ans.map(noteOf).filter((n): n is CareNote => n !== null));
    });
    return () => { live = false; };
  }, [active, reads]);
  useEffect(() => (active ? () => { setShop(null); setNotes([]); } : undefined), [active]);
  const refresh = useCallback(() => setReads((n) => n + 1), []);
  const drop = useCallback((id: string) => setNotes((list) => list.filter((n) => n.id !== id)), []);
  return { shop, notes, refresh, setShop, drop };
}
