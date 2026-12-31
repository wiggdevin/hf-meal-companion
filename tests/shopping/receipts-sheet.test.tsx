// @vitest-environment jsdom
/** The one sheet for receipts: a photo, a look at what was read, and saved. The person can take each one back. */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/PhotoCapture", () => ({ default: ({ label, onReady }: { label: string; onReady: (photo: Blob) => void }) =>
  <button type="button" onClick={() => onReady(new Blob(["photo"]))}>{label}</button> }));
import ReceiptsSheet, { type ReceiptsSheetProps } from "@/components/shopping/receipts/ReceiptsSheet";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { amountText, checkRows, gapOf, lineOf, type CheckRow } from "@/lib/shopping/receipt/check";
import { ReceiptError, removeReceipt, type ReceiptPort } from "@/lib/shopping/receipt/client";
import type { DraftLine, ReceiptDraft, ReceiptKept, ReceiptSaved } from "@/lib/shopping/receipt/read";

const TODAY = "2026-12-31", TAKE = "Agree and take a photo";
const line = (name: string, over: Partial<DraftLine> = {}): DraftLine => ({ name, paid: 3.5, count: 1, size: 16, unit: "oz", weighed: false, common: null, ...over });
const DRAFT: ReceiptDraft = { store: "Aldi", chain: "Aldi", state: "OH", date: "2026-12-30", full: false,
  lines: [line("Oats", { count: 2 }), line("Chicken breast", { paid: 7.21, size: 2.31, unit: "lb", weighed: true }), line("Peanut butter", { size: null, unit: null, common: { size: 16, unit: "oz" } }),
    line("Mango", { size: null, unit: null })] };
const kept = (id: string, over: Partial<ReceiptKept> = {}): ReceiptKept => ({ receiptId: id, store: "Kroger", date: "2026-12-20", foods: 9, shared: false, ...over });
const saved = (over: Partial<ReceiptSaved> = {}): ReceiptSaved => ({ receiptId: "r", saved: 2, removed: false, shared: false, level: { percent: -12, foods: 3 }, ...over });
const settle = () => act(async () => { await new Promise((r) => { setTimeout(r, 0); }); });
async function mount(over: Partial<ReceiptPort> = {}, props: Partial<ReceiptsSheetProps> = {}) {
  const port = { read: vi.fn<ReceiptPort["read"]>(over.read ?? (async () => DRAFT)), save: vi.fn<ReceiptPort["save"]>(over.save ?? (async () => saved())), list: vi.fn<ReceiptPort["list"]>(over.list ?? (async () => [])),
    share: vi.fn<ReceiptPort["share"]>(over.share ?? (async () => undefined)), remove: vi.fn<ReceiptPort["remove"]>(over.remove ?? (async () => undefined)) };
  const onClose = vi.fn();
  render(<ReceiptsSheet account={bindAccount("u1")} today={TODAY} stores={[]} sharing onClose={onClose} port={port} {...props} />);
  await settle();
  return { port, onClose };
}
/** The sheet closed by accident and opened again: the same person, still signed in. */
async function reopen(port: ReceiptPort & { list: { mock: { calls: Parameters<ReceiptPort["list"]>[] } } }, account = { ...port.list.mock.calls[0][0] }) {
  cleanup(); render(<ReceiptsSheet account={account} today={TODAY} stores={[]} sharing onClose={vi.fn()} port={port} />); await settle();
}
/** An answer that comes when the test says so. */
function later<T>() { let give: (value: T) => void = () => {}, fail: (e: Error) => void = () => {}; const wait = new Promise<T>((yes, no) => { give = yes; fail = no; }); return { wait, give, fail }; }
const LOST = new ReceiptError("Too slow.");
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const tap = async (name: string | RegExp) => { fireEvent.click(button(name)); await settle(); };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const share = () => screen.queryByRole("switch", { name: "Share my prices" });
const title = () => { const open = screen.getAllByRole("dialog"); expect(open.length).toBe(1); return within(open[0]).getByRole("heading", { level: 2 }).textContent; };
const sent = (port: { save: { mock: { calls: Parameters<ReceiptPort["save"]>[] } } }) => port.save.mock.calls.map(([, body]) => body);

afterEach(() => { cleanup(); unbindAccount(); });

describe("a receipt", () => {
  it("says what happens to the photo first, reads it, and saves only the lines that are complete", async () => {
    const { port, onClose } = await mount();
    expect(title()).toBe("Your receipts");
    expect(screen.getByText(/An AI service reads the photo and may not keep it\. We delete it right after/)).toBeTruthy();
    expect(port.read).not.toHaveBeenCalled();
    await tap(TAKE);
    expect([title(), port.read.mock.calls[0]?.[2]]).toEqual(["Is this right?", TODAY]);
    expect(button(/^Oats/).textContent).toBe("Oats2 × 16 oz$3.50");
    expect(button(/^Chicken breast/).textContent).toBe("Chicken breast2.31 lb$7.21");
    expect(screen.getByText("2 foods are not complete. Tap to fill in what is missing, or they stay out.")).toBeTruthy();
    await tap("16 oz");
    expect(screen.getByText("1 food is not complete. Tap to fill in what is missing, or it stays out.")).toBeTruthy();
    await tap("Save 3 prices");
    expect(sent(port)).toEqual([{ receiptId: expect.stringMatching(/^[0-9a-f-]{36}$/), store: "Aldi", state: "OH", date: "2026-12-30", today: TODAY, share: false, lines: [
      { name: "Oats", paid: 3.5, count: 2, size: 16, unit: "oz", weighed: false }, { name: "Chicken breast", paid: 7.21, count: 1, size: 2.31, unit: "lb", weighed: true },
      { name: "Peanut butter", paid: 3.5, count: 1, size: 16, unit: "oz", weighed: false }] }]);
    expect(title()).toBe("Receipt saved");
    expect(screen.getByText("Aldi cost you about 12% less than the US average.")).toBeTruthy();
    await tap("Done"); expect(onClose).toHaveBeenCalledOnce();
  });

  it("lets the person correct a line, and leave one out", async () => {
    const { port } = await mount(); await tap(TAKE);
    // A panel that closes is still there for a moment: the weighed line comes first, because its boxes are the ones that differ.
    await tap(/^Chicken breast/); expect([screen.queryByLabelText("How many"), !!screen.getByLabelText("Weight")]).toEqual([null, true]);
    type("Paid ($)", "$6,99"); await tap(/^Chicken breast/); expect(button(/^Chicken breast/).textContent).toBe("Chicken breast2.31 lb$6.99");
    await tap(/^Mango/); type("Size of one", "1"); type("How many", "3"); await tap("pieces");
    expect(button(/^Mango/).textContent).toBe("Mango3 pieces$3.50");
    await tap(/^Oats/); await tap("Leave out Oats");
    await tap("Save 2 prices");
    expect(sent(port)[0].lines.map((l) => [l.name, l.paid, l.count, l.size, l.unit])).toEqual([["Chicken breast", 6.99, 1, 2.31, "lb"], ["Mango", 3.5, 3, 1, "each"]]);
  });

  it("keeps the keyboard on the food after a tap, and on the next one after it is left out", async () => {
    await mount(); await tap(TAKE);
    await tap("16 oz"); expect(document.activeElement).toBe(button(/^Peanut butter/));
    await tap(/^Oats/); await tap("Leave out Oats"); expect(document.activeElement).toBe(button(/^Chicken breast/));
    await tap(/^Mango/); await tap("Leave out Mango"); expect(document.activeElement).toBe(button(/^Peanut butter/));
  });

  it("asks for the store and the day when the photo does not say them", async () => {
    const { port } = await mount({ read: async () => ({ ...DRAFT, store: null, date: null }) }, { stores: ["Corner Shop", "Corner Shop"] });
    await tap(TAKE);
    expect([button(/^Save/).disabled, !!screen.getByText("Which store was it?", { selector: "p" })]).toEqual([true, true]);
    await tap("Corner Shop"); expect(screen.getByText("Which day was it?")).toBeTruthy();
    type("Day", "2026-12-29"); await tap("Save 2 prices");
    expect(sent(port).map((b) => [b.store, b.date])).toEqual([["Corner Shop", "2026-12-29"]]);
  });

  it("goes back to the photo when it could not be read, and says why", async () => {
    await mount({ read: async () => { throw new ReceiptError("That doesn’t look like a store receipt. Try another photo."); } });
    await tap(TAKE);
    expect([title(), screen.getByRole("alert").textContent]).toEqual(["Your receipts", "That doesn’t look like a store receipt. Try another photo."]);
    expect(button(TAKE)).toBeTruthy();
  });

  it("asks for a second photo of a long receipt", async () => {
    await mount({ read: async () => ({ ...DRAFT, full: true }) });
    await tap(TAKE); await tap("Save 2 prices");
    expect(screen.getByText("That was a long receipt.")).toBeTruthy();
    await tap("Photo of the rest"); expect([title(), !!button(TAKE)]).toEqual(["Your receipts", true]);
  });

  it("sends the same receipt under one number, and a corrected one under a new number after the first is gone", async () => {
    const save = vi.fn<ReceiptPort["save"]>(async () => saved()).mockRejectedValueOnce(LOST).mockRejectedValueOnce(LOST);
    const { port } = await mount({ save }); await tap(TAKE);
    await tap("Save 2 prices"); expect(screen.getByRole("alert").textContent).toBe("Too slow.");
    // Closing the sheet between two tries changes nothing: the first one can have got through.
    await reopen(port); expect(screen.getByRole("alert").textContent).toBe("Too slow.");
    await tap("Save 2 prices"); await tap(/^Oats/); await tap("Leave out Oats"); await tap("Save 1 price");
    const ids = sent({ save }).map((b) => b.receiptId);
    expect([ids[0] === ids[1], ids[1] === ids[2], port.remove.mock.calls.map(([, id]) => id)]).toEqual([true, false, [ids[0]]]);
  });

  it("sends no corrected receipt while the first one may still be there", async () => {
    const save = vi.fn<ReceiptPort["save"]>(async () => saved()).mockRejectedValueOnce(LOST), remove = vi.fn<ReceiptPort["remove"]>(async () => undefined).mockRejectedValueOnce(LOST);
    await mount({ save, remove }); await tap(TAKE); await tap("Save 2 prices");
    await tap(/^Oats/); await tap("Leave out Oats"); await tap("Save 1 price");
    expect([save.mock.calls.length, title(), screen.getByRole("alert").textContent]).toEqual([1, "Is this right?", "Too slow."]);
    await tap("Save 1 price");
    const first = sent({ save })[0].receiptId; expect([title(), remove.mock.calls.map(([, id]) => id)]).toEqual(["Receipt saved", [first, first]]);
  });

  it("goes on saving when the sheet closes, once, and says so when it opens again", async () => {
    const { wait, give } = later<ReceiptSaved>(), { port } = await mount({ save: () => wait }); await tap(TAKE); await tap("Save 2 prices");
    await reopen(port); expect([title(), document.querySelector("[inert]") !== null]).toEqual(["Is this right?", true]);
    fireEvent.click(button(/^Save 2 prices/)); fireEvent.click(share()!); await settle();
    expect([port.save.mock.calls.length, share()!.getAttribute("aria-checked")]).toEqual([1, "false"]);
    await act(async () => { give(saved()); }); expect(title()).toBe("Receipt saved");
    await tap("Done"); await reopen(port); expect(title()).toBe("Your receipts");
  });

  it("takes a save back that may have got through when the receipt is thrown away", async () => {
    const save = vi.fn<ReceiptPort["save"]>(async () => saved()).mockRejectedValueOnce(LOST), remove = vi.fn<ReceiptPort["remove"]>(async () => undefined).mockRejectedValueOnce(LOST);
    const { port } = await mount({ save, remove }); await tap(TAKE); await tap("Save 2 prices");
    await tap("Throw it away"); expect([title(), screen.getByRole("alert").textContent]).toEqual(["Is this right?", "Too slow."]);
    const lists = port.list.mock.calls.length; await tap("Throw it away");
    expect([title(), remove.mock.calls.map(([, id]) => id === sent({ save })[0].receiptId), port.list.mock.calls.length]).toEqual(["Your receipts", [true, true], lists + 1]);
  });

  it("lets go of a receipt that the server refused, without asking it again", async () => {
    const { port } = await mount({ save: async () => { throw new ReceiptError("Check the date of the receipt.", 400); } }); await tap(TAKE); await tap("Save 2 prices");
    expect(screen.getByRole("alert").textContent).toBe("Check the date of the receipt."); await tap("Throw it away"); expect([title(), port.remove.mock.calls.length]).toEqual(["Your receipts", 0]);
  });

  it("still reads after it was closed, and only one photo at a time", async () => {
    const { wait, give } = later<ReceiptDraft>(), { port } = await mount({ read: () => wait }); await tap(TAKE);
    await reopen(port); expect(screen.getByRole("status").textContent).toBe("Reading your receipt. This can take half a minute.");
    fireEvent.click(button(TAKE)); await settle(); expect(port.read).toHaveBeenCalledOnce();
    await act(async () => { give(DRAFT); }); expect(title()).toBe("Is this right?");
  });

  it("keeps what was read when the sheet closes by accident, for this person only", async () => {
    const { port } = await mount(); await tap(TAKE); await tap("16 oz"); await reopen(port);
    expect([title(), !!button("Save 3 prices")]).toEqual(["Is this right?", true]);
    unbindAccount(); await reopen(port, bindAccount("u2")); expect(title()).toBe("Your receipts");
  });

  it("shows nobody a receipt that was read for somebody else", async () => {
    const { wait, give } = later<ReceiptDraft>(), { port } = await mount({ read: () => wait }); await tap(TAKE);
    unbindAccount(); await reopen(port, bindAccount("u2")); await act(async () => { give(DRAFT); }); expect(title()).toBe("Your receipts");
  });

  it("does not come back after it was thrown away", async () => {
    const { port } = await mount(); await tap(TAKE); await tap("Throw it away"); expect([title(), port.remove.mock.calls.length]).toEqual(["Your receipts", 0]); await reopen(port);
    expect(title()).toBe("Your receipts");
  });
});

describe("sharing", () => {
  it("is off until the person turns it on", async () => {
    const { port } = await mount(); await tap(TAKE);
    expect(share()?.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(share()!); await tap("Save and share 2 prices");
    expect(sent(port)[0].share).toBe(true);
  });

  it("keeps a no, also when the sheet closes and opens again", async () => {
    const { port } = await mount({ list: async () => [kept("a", { shared: true })] }); await tap(TAKE);
    expect(!!button("Save and share 2 prices")).toBe(true); fireEvent.click(share()!); await reopen(port);
    expect(share()?.getAttribute("aria-checked")).toBe("false"); await tap("Save 2 prices"); expect(sent(port)[0].share).toBe(false);
  });

  it("is off for the next receipt after it was stopped for all, also when the list does not load again", async () => {
    const list = vi.fn<ReceiptPort["list"]>(async () => { throw LOST; }).mockResolvedValueOnce([kept("a", { shared: true })]).mockResolvedValueOnce([kept("a", { shared: true })]).mockResolvedValueOnce([kept("a", { shared: true })]);
    const { port } = await mount({ list }); await tap(TAKE); await tap("Save and share 2 prices"); await tap("Add another receipt");
    fireEvent.click(share()!); await settle(); expect([port.share.mock.calls.map(([, on]) => on), share()?.getAttribute("aria-checked")]).toEqual([[false], "false"]);
    await tap(TAKE); await tap("Save 2 prices"); expect(sent(port).map((b) => b.share)).toEqual([true, false]);
  });

  it("is off from the tap on that stops it, before the answer comes, and in a sheet that opens again", async () => {
    const stop = later<void>(), { port } = await mount({ list: async () => [kept("a", { shared: true })], share: () => stop.wait });
    fireEvent.click(share()!); await tap(TAKE); expect(share()?.getAttribute("aria-checked")).toBe("false");
    await tap("Throw it away"); await reopen(port); await tap(TAKE); expect(share()?.getAttribute("aria-checked")).toBe("false");
    await act(async () => { stop.give(); }); await tap("Save 2 prices"); expect(sent(port)[0].share).toBe(false);
  });

  it("does not listen to an old list that comes after a stop", async () => {
    const old = later<ReceiptKept[]>(), list = vi.fn<ReceiptPort["list"]>(async () => [kept("a")]).mockRejectedValueOnce(LOST).mockResolvedValueOnce([kept("a", { shared: true })]);
    const { port } = await mount({ list }); await tap("Try again");
    list.mockReturnValueOnce(old.wait); await tap(TAKE); await tap("Throw it away");
    fireEvent.click(share()!); await settle(); await act(async () => { old.give([kept("a", { shared: true })]); });
    expect([port.share.mock.calls.map(([, on]) => on), share()?.getAttribute("aria-checked")]).toEqual([[false], "false"]);
  });

  it("does not move by itself when the list comes late", async () => {
    const { wait, give } = later<ReceiptKept[]>(); await mount({ list: () => wait }); await tap(TAKE);
    await act(async () => { give([kept("a", { shared: true })]); }); expect(share()?.getAttribute("aria-checked")).toBe("false");
  });

  it.each([["all of them", true, "true"], ["some of them", false, "false"]])("starts from what the person chose before: %s shared", async (_what, both, on) => {
    await mount({ list: async () => [kept("a", { shared: true }), kept("b", { shared: both })] }); await tap(TAKE);
    expect(share()?.getAttribute("aria-checked")).toBe(on);
  });

  it("is not offered, and not sent, while it is not on", async () => {
    const { port } = await mount({ list: async () => [kept("a")] }, { sharing: false });
    expect(share()).toBeNull(); await tap(TAKE); expect(share()).toBeNull();
    await tap("Save 2 prices"); expect("share" in sent(port)[0]).toBe(false);
  });

  it("stops for all with one tap, also when only some are shared or sharing is no longer offered", async () => {
    for (const sharing of [true, false]) {
      const list = vi.fn<ReceiptPort["list"]>(async () => [kept("a")]).mockResolvedValueOnce([kept("a", { shared: true }), kept("b")]);
      const { port } = await mount({ list }, { sharing });
      expect(screen.getByText("1 of 2 receipts are shared. Turn it off to share none.")).toBeTruthy();
      fireEvent.click(share()!); await settle();
      expect([port.share.mock.calls.map(([, on]) => on), share()?.getAttribute("aria-checked") ?? null]).toEqual([[false], sharing ? "false" : null]);
      cleanup(); unbindAccount();
    }
  });
});

describe("saved receipts", () => {
  it("are listed, and each one can be removed after one question, in the same place", async () => {
    const list = vi.fn<ReceiptPort["list"]>(async () => []).mockResolvedValueOnce([kept("a", { shared: true })]);
    const { port } = await mount({ list });
    expect(screen.getByText("20 Dec · 9 foods · Shared")).toBeTruthy();
    await tap("Remove your Kroger receipt of 20 Dec");
    expect(title()).toBe("Remove your Kroger receipt?"); expect(port.remove).not.toHaveBeenCalled();
    await tap("Remove receipt");
    expect([title(), port.remove.mock.calls.map(([, id]) => id), screen.queryByRole("region", { name: "Saved receipts" })]).toEqual(["Your receipts", ["a"], null]);
  });

  it("stay and say so when one could not be removed", async () => {
    await mount({ list: async () => [kept("a")], remove: async () => { throw new ReceiptError("No connection."); } });
    await tap(/^Remove your Kroger/); await tap("Remove receipt");
    expect([title(), screen.getByRole("alert").textContent, !!button(/^Remove your Kroger/)]).toEqual(["Your receipts", "No connection.", true]);
  });

  it("says the newest thing that went wrong", async () => {
    await mount({ list: async () => [kept("a")], read: async () => { throw new ReceiptError("No receipt."); }, remove: async () => { throw new ReceiptError("No connection."); } });
    await tap(TAKE); expect(screen.getByRole("alert").textContent).toBe("No receipt.");
    await tap(/^Remove your Kroger/); await tap("Remove receipt"); expect(screen.getByRole("alert").textContent).toBe("No connection.");
    await tap(TAKE); expect(screen.getByRole("alert").textContent).toBe("No receipt.");
  });

  it("can be read again when they did not load, and a photo works without them", async () => {
    const list = vi.fn<ReceiptPort["list"]>(async () => [kept("a")]).mockRejectedValueOnce(new ReceiptError("Too slow."));
    await mount({ list }); expect(button(TAKE)).toBeTruthy();
    await tap("Try again"); expect([screen.queryByRole("alert"), !!button(/^Remove your Kroger/)]).toEqual([null, true]);
  });
});

describe("the phone's side", () => {
  it("takes a receipt that is not there for removed, and nothing else", async () => {
    const answer = (status: number) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(status === 200 ? { ok: true } : { message: "Not now." }, { status })));
    const account = bindAccount("u1"), remove = () => removeReceipt(account, "r1").then(() => "gone", (e: Error) => e.message);
    try { for (const [status, said] of [[200, "gone"], [404, "gone"], [503, "Not now."]] as const) { answer(status); expect(await remove()).toBe(said); } } finally { vi.unstubAllGlobals(); }
  });
});

describe("the boxes", () => {
  const row = (over: Partial<CheckRow>): CheckRow => ({ ...checkRows([line("Rice")])[0], ...over });
  it.each<[string, Partial<CheckRow>, string | null]>([
    ["a plain line", {}, "16 oz"], ["a comma for the cents", { paid: "3,49" }, "16 oz"], ["a dollar sign", { paid: "$ 4" }, "16 oz"], ["a comma in a thousand", { size: "1,200", unit: "g" }, "1200 g"],
    ["no price", { paid: "" }, null], ["a price of nothing", { paid: "0" }, null], ["words", { size: "a bag" }, null], ["no unit", { unit: null }, null], ["half a pack", { count: "1.5" }, null],
    ["too much money", { paid: "501" }, null], ["a minus", { paid: "-3" }, null], ["two packs of pieces", { count: "2", size: "12", unit: "each" }, "24 pieces"], ["one piece", { size: "1", unit: "each" }, "1 piece"],
    ["a weight has no packs", { weighed: true, count: "9", unit: "lb", size: "1.5" }, "1.5 lb"], ["pieces are not weighed", { weighed: true, count: "2", unit: "each", size: "1" }, "2 pieces"],
    ["less than a cent", { paid: "0.004" }, null],
  ])("%s", (_name, over, text) => { const found = lineOf(row(over)); expect(found && amountText(found)).toBe(text); expect(gapOf(row(over)) === null).toBe(text !== null); });
  it("says what is missing", () => { expect([{ size: "" }, { unit: null }, { paid: "" }, { count: "0" }].map((over) => gapOf(row(over)))).toEqual(["size", "size", "paid", "count"]); });
});
