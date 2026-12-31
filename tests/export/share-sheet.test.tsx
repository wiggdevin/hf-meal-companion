// @vitest-environment jsdom
/** How an export leaves the app. The phone is a fake here: only a real iPhone shows whether the file is there. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExportCard from "@/components/ExportCard";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { handOver } from "@/lib/share-files";
import { TEST_USER } from "@/tests/helpers/account";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari", ANDROID = "Mozilla/5.0 (Linux; Android 15) Chrome";
const share = vi.fn<(data: { files: File[] }) => Promise<void>>(), canShare = vi.fn(() => true);
let links: string[] = [];
const refuse = (name: string) => share.mockRejectedValueOnce(new DOMException("no", name));
const phone = (userAgent: string, standalone: boolean) => vi.stubGlobal("navigator", { userAgent, platform: "", maxTouchPoints: 5, standalone, share, canShare });
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const file = () => new File(["a"], "meals.csv", { type: "text/csv" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); unbindAccount(); bindAccount(TEST_USER);
  share.mockReset().mockResolvedValue(); canShare.mockReset().mockReturnValue(true); links = [];
  URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { links = [...links, this.download]; });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("local_date,note\r\n", { status: 200 })));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); delete window.jadasNative; });

describe("where a file goes", () => {
  it("to the share menu on an iPhone and in an installed app, with nothing but the file in it", async () => {
    for (const [agent, installed] of [[IPHONE, false], [IPHONE, true], [ANDROID, true]] as const) {
      phone(agent, installed); const one = file();
      expect(await handOver(one, false)).toBe("shared"); expect(share.mock.lastCall).toEqual([{ files: [one] }]);
    }
    expect(links).toEqual([]);
  });
  it("to a download in any other browser, whose address stays good while the file is read", async () => {
    phone(ANDROID, false); expect(await handOver(file(), false)).toBe("downloaded");
    expect([links, share.mock.calls.length]).toEqual([["meals.csv"], 0]);
    await settle(30_000); expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    await settle(30_000); expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:x");
  });
  it.each([
    ["an iPhone app that takes no such file", IPHONE, true, false, null, "refused", 0],
    ["an iPhone app whose menu fails", IPHONE, true, true, "DataError", "refused", 0],
    ["Safari that takes no such file", IPHONE, false, false, null, "downloaded", 1],
    ["Safari whose menu fails", IPHONE, false, true, "DataError", "downloaded", 1],
    ["another installed app whose tap was too old", ANDROID, true, true, "NotAllowedError", "downloaded", 1],
  ] as const)("in %s", async (_, agent, installed, takes, error, how, downloads) => {
    phone(agent, installed); canShare.mockReturnValue(takes); if (error) refuse(error);
    expect([await handOver(file(), false), links.length]).toEqual([how, downloads]);
  });
  it("never to a link in the native iPhone app, where nothing takes it", async () => {
    phone(IPHONE, false); window.jadasNative = { isNativeIOS: true }; canShare.mockReturnValue(false);
    expect([await handOver(file(), false), links]).toEqual(["refused", []]);
  });
  it("to a download on the second tap where the menu may have no place to save", async () => {
    phone(ANDROID, true); refuse("AbortError"); expect([await handOver(file(), false), links]).toEqual(["closed", []]);
    expect([await handOver(file(), true), links, share.mock.calls.length]).toEqual(["downloaded", ["meals.csv"], 1]);
  });
});

describe("what the card says", () => {
  const page = () => document.body.textContent ?? "", save = () => screen.queryByRole("button", { name: "Save the file" });
  const get = async () => {
    render(<ExportCard />); fireEvent.click(screen.getByRole("button", { name: "Download your data" }));
    fireEvent.click(screen.getByRole("button", { name: "Download meals CSV" })); await settle();
  };
  const tapSave = async () => { const button = save()!; button.focus(); fireEvent.click(button); await settle(); };

  it("says that a file was shared, and never that it was saved or downloaded", async () => {
    phone(IPHONE, true); await get();
    expect(page()).toContain("Shared. Check that the file is where you sent it."); expect(page()).not.toMatch(/Downloaded|Saved/); expect(save()).toBeNull();
    expect(share.mock.lastCall![0].files.map((f) => f.name)).toEqual(["meals-all-all.csv"]);
  });
  it("offers the file again when the tap was too old, without reading it twice", async () => {
    phone(IPHONE, true); refuse("NotAllowedError"); await get();
    expect(page()).toContain("Your file is ready. Tap Save the file, then Save to Files."); expect(page()).not.toMatch(/Downloaded|Shared/);
    await tapSave(); expect(page()).toContain("Shared."); expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[1][0].files[0]).toBe(share.mock.calls[0][0].files[0]);
    expect(document.activeElement?.textContent).toContain("Shared.");
  });
  it("says that nothing is saved when they close the menu, each time", async () => {
    phone(IPHONE, true); refuse("AbortError"); refuse("AbortError"); await get();
    expect(page()).toContain("Not saved yet. Tap Save the file to try again."); await tapSave();
    expect(page()).toContain("Not saved yet."); expect(page()).not.toMatch(/Downloaded|Shared/); expect(document.activeElement).toBe(save());
  });
  it("stays usable on a phone that never answers", async () => {
    phone(IPHONE, true); share.mockReturnValueOnce(new Promise(() => {})); await get();
    expect(page()).toContain("Your file is ready."); refuse("InvalidStateError"); await tapSave();
    expect(page()).toContain("The share menu is open already."); await tapSave(); expect(page()).toContain("Shared.");
  });
  it("does not take a download back when the menu of the first tap answers late", async () => {
    let close!: (e: Error) => void;
    phone(ANDROID, true); share.mockReturnValueOnce(new Promise((_, reject) => { close = reject; })); await get(); await tapSave();
    expect([page().includes("Download started."), links]).toEqual([true, ["meals-all-all.csv"]]);
    close(new DOMException("closed", "AbortError")); await settle(); expect(page()).toContain("Download started."); expect(page()).not.toContain("Not saved yet.");
  });
  it("sends them to Safari when the app cannot hand the file over", async () => {
    phone(IPHONE, true); refuse("NotAllowedError"); refuse("NotAllowedError"); await get(); await tapSave();
    expect(screen.getByRole("alert").textContent).toContain("Try again, or open JADOS in Safari and download there."); expect([links, save() !== null]).toEqual([[], true]);
  });
  it("keeps keyboard focus on the button when the app refuses the file again", async () => {
    phone(IPHONE, true); canShare.mockReturnValue(false); await get(); await tapSave();
    expect(screen.getByRole("alert").textContent).toContain("This app could not save the file."); expect(document.activeElement).toBe(save());
  });
  it("says only that a download started in a browser", async () => {
    phone(ANDROID, false); await get();
    expect(page()).toContain("Download started. Look for the file in your downloads."); expect([links, save()]).toEqual([["meals-all-all.csv"], null]);
  });
  it("lets one export run at a time, and goes on when the share menu of one never answers", async () => {
    let answer!: (r: Response) => void; phone(IPHONE, true); share.mockReturnValueOnce(new Promise(() => {}));
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => { answer = done; })));
    render(<ExportCard />); fireEvent.click(screen.getByRole("button", { name: "Download your data" }));
    const all = screen.getByRole<HTMLButtonElement>("button", { name: "Download all my data" }), meals = screen.getByRole<HTMLButtonElement>("button", { name: "Download meals CSV" });
    fireEvent.click(all); await settle(); expect(meals.disabled).toBe(true);
    answer(new Response('{"data":{},\n"complete":true,"missing":[]}')); await settle(); await settle();
    expect([share.mock.lastCall![0].files[0].name, meals.disabled]).toEqual(["jados-my-data.json", false]);
    fireEvent.click(meals); await settle(); expect(all.disabled).toBe(true);
  });
  it("keeps the file from the next person on this phone", async () => {
    phone(IPHONE, true); refuse("AbortError"); await get(); bindAccount("22222222-2222-4222-8222-222222222222"); await tapSave();
    expect([share.mock.calls.length, save()]).toEqual([1, null]); expect(page()).toContain("Could not download. Try again.");
  });
});
