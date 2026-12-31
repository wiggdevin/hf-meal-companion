"use client";
/**
 * Where the person is with a receipt: the photo, the check, the save. It outlives the sheet, because the photo is gone once it is read
 * and a save goes on when the sheet closes. In memory only, and for the account it began with.
 */
import { AccountChanged, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { checkRows, lineOf, type CheckRow } from "@/lib/shopping/receipt/check";
import { ReceiptError, type ReceiptPort } from "@/lib/shopping/receipt/client";
import type { ReceiptSaved } from "@/lib/shopping/receipt/read";

export type Check = { store: string; state: string | null; date: string; rows: CheckRow[]; full: boolean; /** Its prices count for others too. */ share: boolean };
export type Saved = ReceiptSaved & { store: string; full: boolean };
/** A save without an answer: it can have got through under this number. */
type Sent = { id: string; said: string };
type Checking = { at: "check"; check: Check; busy: "save" | "drop" | null; error: string | null; sent: Sent | null };
export type Phase = { at: "home"; error: string | null } | { at: "reading" } | Checking | { at: "saved"; saved: Saved };

export const HOME: Phase = { at: "home", error: null };
let desk: { epoch: number; phase: Phase } = { epoch: -1, phase: HOME };
const listeners = new Set<() => void>();
function put(epoch: number, phase: Phase) { desk = { epoch, phase }; for (const tell of [...listeners]) tell(); }
/** Work that ends late changes nothing when the person, or another account, is somewhere else by then. */
const landing = (h: AccountHandle, from: Phase) => (next: Phase) => { if (desk.epoch === h.epoch && desk.phase === from) put(h.epoch, next); };
const words = (e: unknown, otherwise: string) => (e instanceof ReceiptError ? e.message : otherwise);
onAccountGone(() => put(-1, HOME));

export const watchDesk = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
export const phaseOf = (h: AccountHandle): Phase => (desk.epoch === h.epoch ? desk.phase : HOME);
export const goHome = (h: AccountHandle) => put(h.epoch, HOME);
/** A stop counts from the tap on, also when its answer is late or the sheet is closed: no receipt after it starts shared by itself. */
let stopped = -1;
export const askedToStop = (h: AccountHandle): boolean => stopped === h.epoch;
export const noteShare = (h: AccountHandle, on: boolean) => { stopped = on ? -1 : h.epoch; };
/** What the person closes is done: only a receipt that is not saved yet, or still being read, is there again the next time. */
export function leaveDesk(h: AccountHandle) { if (["home", "saved"].includes(phaseOf(h).at)) goHome(h); }

/** `share`: how the switch stands at first. It never moves by itself after that. */
export async function readPhoto(h: AccountHandle, port: ReceiptPort, photo: Blob, today: string, share: boolean): Promise<void> {
  if (phaseOf(h).at === "reading") return;
  const reading: Phase = { at: "reading" }, land = landing(h, reading);
  put(h.epoch, reading);
  try {
    const { store, state, date, lines, full } = await port.read(h, photo, today);
    land({ at: "check", check: { store: store ?? "", state, date: date ?? "", rows: checkRows(lines), full, share }, busy: null, error: null, sent: null });
  } catch (e) { land(e instanceof AccountChanged ? HOME : { at: "home", error: words(e, "Couldn't read that photo. Try again.") }); }
}
export function editCheck(h: AccountHandle, part: Partial<Check>) {
  const now = phaseOf(h);
  if (now.at === "check" && !now.busy) put(h.epoch, { ...now, check: { ...now.check, ...part }, error: null });
}
const begin = (h: AccountHandle, busy: "save" | "drop") => {
  const from = phaseOf(h);
  if (from.at !== "check" || from.busy) return null;
  const working: Checking = { ...from, busy, error: null };
  put(h.epoch, working);
  return { from, land: landing(h, working) };
};
/** The server looked at it and said no: nothing was saved. */
const refused = (e: unknown) => e instanceof ReceiptError && [400, 413, 422].includes(e.status ?? 0);
/** Saves the lines that are complete. `sharing` false: there is nothing to say about sharing. */
export async function saveCheck(h: AccountHandle, port: ReceiptPort, today: string, sharing: boolean): Promise<void> {
  const job = begin(h, "save");
  if (!job) return;
  const { from, land } = job, { state, date, rows, full, share } = from.check, store = from.check.store.trim(), lines = rows.flatMap((r) => lineOf(r) ?? []);
  const body = { store, state, date, today, lines, ...(sharing ? { share } : {}) }, said = JSON.stringify(body);
  let { sent } = from, fresh = false;
  try {
    // The same receipt again keeps its number, so it is saved once. After a change the first one has to be gone before the new one goes.
    if (sent && sent.said !== said) { await port.remove(h, sent.id); sent = null; }
    if (!sent) { sent = { id: crypto.randomUUID(), said }; fresh = true; }
    const saved = await port.save(h, { receiptId: sent.id, ...body });
    land({ at: "saved", saved: { ...saved, store, full } });
  } catch (e) { land(e instanceof AccountChanged ? HOME : { ...from, sent: fresh && refused(e) ? null : sent, error: words(e, "Your receipt did not save. Try again.") }); }
}
/** Throws the check away, and with it a save that may have got through. */
export async function dropCheck(h: AccountHandle, port: ReceiptPort): Promise<void> {
  const job = begin(h, "drop");
  if (!job) return;
  try { if (job.from.sent) await port.remove(h, job.from.sent.id); job.land(HOME); }
  catch (e) { job.land(e instanceof AccountChanged ? HOME : { ...job.from, error: words(e, "That did not work. Try again.") }); }
}
