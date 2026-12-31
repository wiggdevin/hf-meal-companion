"use client";
import { useEffect, useRef, useState } from "react";
import { readOf } from "@/components/plan/PhotoResult";
import { usePlanPhoto, type PhotoSource, type PhotoWhere } from "@/components/plan/usePlanPhoto";
import { aiLabelCopy } from "@/components/ui/AiLabel";
import { readHubDay, type HubDay } from "@/components/recipes-hub/useHubDay";
import { CoachError, postTurn, type CoachClientTurnResponse } from "@/lib/coach-client";
import { AccountChanged, assertCurrent, currentAccountOrNull, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { InspireError } from "@/lib/plan/inspire-client";
import type { PhotoRead, PlanSource } from "@/lib/plan/inspire-types";
import { inspireSource, recipeSearchFor } from "@/lib/plan/quick-picks";
import { searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import { asksMedicineEmergency } from "@/lib/coach/onboarding-safety";
import { chipPrompt, eatenStatement, hubSearchFor, type AskChip } from "@/lib/recipes-hub/hub";
import { recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import type { Provenance } from "@/lib/types";

const ACCT_ERR = { message: "Account changed. Close and reopen.", retryable: false };
const PHOTO_PROMPT = "Suggest three recipes or meals I can have today that fit my remaining macros, built"
  + " mostly from the foods in the PLAN SOURCE data (my photo).";
export type HubAsk = { label: string; text: string };
export const answerProvenance = (turn: Provenance | undefined, read: Provenance | null) => aiLabelCopy(turn) || !read ? turn : read;
const failInfo = (c: unknown) => !(c instanceof CoachError) || c.status === 0
  ? { message: "Couldn’t reach the coach. Check your connection and try again.", retryable: true }
  : c.status === 404 ? { message: "Recipe ideas aren’t available right now.", retryable: false }
    : { message: c.message || "Something went wrong. Try again.", retryable: c.status === 429 || c.status >= 500 };

/** Manages recipe widget coach turns, parallel catalog searches, photo reads, and log reviews. */
export function useHubAsk({ day, recipesOn, onLogged }: { day: HubDay; recipesOn: boolean; onLogged?: () => void }) {
  const [opening] = useState(currentAccountOrNull);
  const [asked, setAsked] = useState<HubAsk | null>(null);
  const [response, setResponse] = useState<CoachClientTurnResponse | null>(null);
  const [catalog, setCatalog] = useState<RecipeCandidate[] | null>(null);
  const { reader: catReader, stale: catalogStale } = useRecipeReader<RecipeCandidate[]>({ apply: setCatalog, judged: recipesJudgedNow });
  const dropCat = () => { catReader.clear(); setCatalog(null); };
  const [loading, setLoading] = useState(false); const [reading, setReading] = useState(false);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); const [logged, setLogged] = useState<string | null>(null);
  const [photoRead, setPhotoRead] = useState<PhotoRead | null>(null); const [readBy, setReadBy] = useState<Provenance | null>(null);
  const threadId = useRef<string | null>(null); const busyRef = useRef(false); const run = useRef(0);
  const last = useRef<{ ask: HubAsk; search: RecipeSearch | null; planSource?: PlanSource; read?: Provenance } | null>(null);

  const reset = (nextAsk: HubAsk | null, nextRead: Provenance | null = null) => {
    setAsked(nextAsk); setResponse(null); setReadBy(nextRead); setError(null); setConfirm(null); setLogged(null); photo.setShown(null);
  };
  const where = (): PhotoWhere => {
    let now = day; try { now = readHubDay(); } catch { /* keep rendered day */ }
    return { slot: now.slot, date: now.date, time: now.time, targetKcal: now.remaining?.kcal };
  };
  const photo = usePlanPhoto({
    slot: day.slot, date: day.date, time: day.time, targetKcal: day.remaining?.kcal, where,
    onError: (m) => setError(m ? { message: m, retryable: false } : null),
    onAccountChanged: () => setError(ACCT_ERR),
    onLogged: () => { setLogged("Logged."); setConfirm(null); onLogged?.(); },
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onAccountGone(() => { reset(null); dropCat(); setPhotoRead(null); photo.forget(); setError(ACCT_ERR); }), []);

  const account = (): AccountHandle | null => {
    try { if (!opening) throw new AccountChanged(); assertCurrent(opening); return opening; }
    catch { setError(ACCT_ERR); return null; }
  };
  const findRecipes = (search: RecipeSearch | null, mine: number, h: AccountHandle) => {
    dropCat(); if (!recipesOn || !search) return;
    void catReader.read(async (sig) => {
      const res = await searchCatalogRecipes(search, sig);
      if (mine !== run.current || !isCurrent(h)) throw new AccountChanged();
      return res.recipes;
    });
  };
  async function turn(ask: HubAsk, search: RecipeSearch | null, planSource?: PlanSource, read?: Provenance) {
    if (busyRef.current) return false;
    const h = account(); if (!h) return false;
    busyRef.current = true; const mine = ++run.current;
    last.current = { ask, search, planSource, read }; reset(ask, read ?? null); setLoading(true); findRecipes(search, mine, h);
    try {
      const ans = await postTurn({ threadId: threadId.current, messageId: crypto.randomUUID(),
        text: ask.text, surface: "recipes", ...(planSource ? { planSource } : {}) }, { account: h });
      assertCurrent(h); threadId.current = ans.threadId;
      if (mine === run.current) setResponse(ans);
      return true;
    } catch (c) {
      if (c instanceof AccountChanged) { setError(ACCT_ERR); return false; }
      if (mine === run.current) setError(failInfo(c));
      return false;
    } finally { busyRef.current = false; if (mine === run.current) setLoading(false); }
  }
  function send(text: string): Promise<boolean> {
    const q = text.trim(); if (!q || busyRef.current) return Promise.resolve(false);
    // "I had my metformin twice" is no meal to log and no wish for a recipe: the answer is the emergency reply.
    if (asksMedicineEmergency(q)) return turn({ label: q, text: q }, null);
    if (eatenStatement(q)) { run.current += 1; reset({ label: q, text: q }); dropCat(); setConfirm(q); return Promise.resolve(true); }
    return turn({ label: q, text: q }, hubSearchFor({ wish: q }));
  }
  async function readSource(source: PhotoSource) {
    if (busyRef.current || (!("file" in source) && !photo.photo)) return;
    const h = account(); if (!h) return;
    busyRef.current = true; let held = true; setReading(true); setError(null); setConfirm(null); setLogged(null);
    try {
      const res = await photo.read(h, source); assertCurrent(h); if (!res) return;
      setPhotoRead(readOf(res.kind));
      if (res.kind === "plate" || res.kind === "menu") {
        run.current += 1; reset({ label: "Your photo", text: "" }); dropCat(); photo.setShown(res); return;
      }
      if (!res.ingredients.length && !res.title) {
        setError({ message: "I couldn’t spot any food there. Try a closer photo.", retryable: false }); return;
      }
      setReading(false); busyRef.current = false; held = false;
      await turn({ label: "Your photo", text: PHOTO_PROMPT }, recipeSearchFor({ kind: "inspire", found: res }),
        inspireSource(res), res.provenance);
    } catch (c) {
      setError(c instanceof AccountChanged ? ACCT_ERR
        : { message: c instanceof InspireError ? c.message : "Couldn’t read that. Try again.", retryable: false });
    } finally { if (held) busyRef.current = false; setReading(false); }
  }
  return {
    asked, response, catalog, catalogStale, loading, reading, error, confirm, logged, photo, account, send,
    madeBy: answerProvenance(response?.provenance, readBy), busy: loading || reading || photo.logging !== null,
    matching: photo.logging === "text", photoRead: photo.photo ? photoRead : null,
    chip: (pick: AskChip) => turn({ label: pick, text: chipPrompt(pick) }, hubSearchFor({ chip: pick })),
    readPhoto: (file: Blob) => readSource({ file }), rereadPhoto: (as: PhotoRead) => readSource({ as }),
    logIt: (t: string) => { const h = account(); if (h) { setConfirm(null); void photo.reviewText(h, t); } },
    confirmReview: async (e: Parameters<typeof photo.confirm>[1]) => { const h = account(); return h ? photo.confirm(h, e) : null; },
    reviewDone: () => { photo.cancelReview(); setLogged("Logged."); setConfirm(null); onLogged?.(); },
    retry: () => { const p = last.current; if (p) void turn(p.ask, p.search, p.planSource, p.read); },
    cancelConfirm: () => setConfirm(null),
  };
}
