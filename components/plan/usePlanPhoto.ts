"use client";

import { useRef, useState } from "react";
import { AccountChanged, assertCurrent, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readPlanPhoto, uploadPlanPhoto, type UploadedPhoto } from "@/lib/plan/inspire-client";
import type { InspireResult, PhotoRead } from "@/lib/plan/inspire-types";
import { commitPanelDraft, logDescribed, proposeDescribed, proposePlate,
  type PanelDraft, type PanelLogResult, type PanelProposal } from "@/lib/plan/photo-log";
import type { DraftEdits } from "@/lib/capture-client";
import type { MenuPick } from "@/lib/plan/photo-result";
import type { SlotId } from "@/lib/types";

export type PhotoSource = { file: Blob; as?: PhotoRead } | { as: PhotoRead };
export type PhotoWhere = { slot: SlotId; date: string; time: string; targetKcal: number | undefined };

const LOG_FAIL = "That didn’t log. Check your connection and try again.";
const PROPOSE_FAIL = "That didn’t go through. Check your connection and try again.";

/** Plan panel photo upload/read/propose/log state guarded against mid-flight account switches. */
export function usePlanPhoto({ slot, date, time, targetKcal, where, onLogged, onError, onAccountChanged }: PhotoWhere & {
  where?: () => PhotoWhere;
  onLogged: (filedDate: string) => void; onError: (message: string | null) => void; onAccountChanged: () => void;
}) {
  const [photo, setPhoto] = useState<UploadedPhoto | null>(null);
  const [shown, setShown] = useState<InspireResult | null>(null);
  const [logging, setLogging] = useState<string | null>(null);
  const [review, setReview] = useState<PanelDraft | null>(null);
  const loggingRef = useRef(false);
  const now = (): PhotoWhere => where?.() ?? { slot, date, time, targetKcal };

  async function read(h: AccountHandle, source: PhotoSource): Promise<InspireResult | null> {
    try {
      const uploaded = "file" in source ? await uploadPlanPhoto(h, source.file) : photo;
      if (!uploaded) return null;
      assertCurrent(h);
      if ("file" in source) { setPhoto(uploaded); setShown(null); }
      const at = now();
      const result = await readPlanPhoto(h, uploaded.mediaPath, at.date, { as: source.as, targetKcal: at.targetKcal });
      assertCurrent(h);
      return result;
    } catch (caught) {
      if (caught instanceof AccountChanged || !isCurrent(h)) throw new AccountChanged();
      throw caught;
    }
  }

  async function run<T>(h: AccountHandle, key: string, work: () => Promise<T>,
    onResult: (out: T) => void, onFail: () => T | undefined): Promise<T | undefined> {
    if (loggingRef.current) return undefined;
    loggingRef.current = true; setLogging(key); onError(null);
    try {
      assertCurrent(h);
      const out = await work();
      if (!isCurrent(h)) { onAccountChanged(); return undefined; }
      onResult(out);
      return out;
    } catch (caught) {
      if (caught instanceof AccountChanged || !isCurrent(h)) { onAccountChanged(); return undefined; }
      return onFail();
    } finally { loggingRef.current = false; setLogging(null); }
  }

  const withWhere = <T,>(fn: (at: PhotoWhere, viewed: { date: string; time: string }) => Promise<T>) => () => {
    const at = now();
    return fn(at, { date: at.date, time: at.time });
  };
  const propose = (h: AccountHandle, key: string, work: () => Promise<PanelProposal>) =>
    void run(h, key, work, (out) => (out.ok ? setReview(out.pending) : onError(out.message)),
      () => { onError(PROPOSE_FAIL); return undefined; });

  return {
    photo, shown, setShown, logging, read, review,
    cancelReview: () => setReview(null),
    forget: () => setPhoto(null),
    busy: () => loggingRef.current,
    confirm: async (h: AccountHandle, edits: DraftEdits): Promise<PanelLogResult | null> =>
      !review ? null : (await run(h, "review", () => commitPanelDraft(h, review, edits), () => {},
        () => ({ ok: false, message: LOG_FAIL }))) ?? null,
    reviewPlate: (h: AccountHandle, factor: number) =>
      photo && propose(h, "plate", withWhere((at, viewed) => proposePlate(h, photo.image, at.slot, factor, viewed))),
    reviewPick: (h: AccountHandle, pick: MenuPick) =>
      propose(h, pick.name, withWhere((at, viewed) => proposeDescribed(h, pick.name, at.slot, viewed))),
    reviewText: (h: AccountHandle, text: string) =>
      propose(h, "text", withWhere((at, viewed) => proposeDescribed(h, text, at.slot, viewed))),
    logText: async (h: AccountHandle, text: string): Promise<void> => {
      await run(h, "text", withWhere((at, viewed) => logDescribed(h, text, at.slot, viewed)),
        (out) => (out.ok ? onLogged(out.date) : onError(out.message)),
        () => { onError(LOG_FAIL); return undefined; });
    },
  };
}
