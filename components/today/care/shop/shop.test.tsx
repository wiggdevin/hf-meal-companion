// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import CareShop from "./CareShop";

const sound = vi.hoisted(() => ({ play: vi.fn(), unlockAudio: vi.fn(), muted: false }));
vi.mock("@/components/today/care/sound", () => ({
  play: sound.play, unlockAudio: sound.unlockAudio, readMuted: () => sound.muted, silence: () => {},
}));

import { LEAVES, LEDGER_COPY, SHOP_ITEMS, SLOTS, itemById, placesFor } from "./catalog";
import { MASCOTS, MASCOT_KEYS } from "@/components/today/island/mascots";
import { equip, pendingSeeds, purchase, seeds, type ShopState } from "./shop-state";
import { attr, btn, publicAssetExists, renderMotion, role } from "@/tests/helpers/coloc/components/today/_test-helpers";

const SHOP_CSS = readFileSync(join(process.cwd(), "components/today/care/shop/Shop.module.css"), "utf8");
const click = async (el: Element) => { await act(async () => { fireEvent.click(el); }); };
const live = () => document.querySelector("[aria-live]")?.textContent;
const START: ShopState = {
  balance: 42, owned: ["leaf-pin"], equipped: { pin: "leaf-pin" }, rev: 1, receipts: {},
  ledger: [{ id: "d1", kind: "day_recorded", delta: 2, localDate: "2026-10-07", status: "pending" },
    { id: "c6", kind: "day_complete", delta: 2, localDate: "2026-10-06", status: "settled" }],
};
function Harness({ start }: { start: ShopState }) {
  const [state, setState] = useState(start); return <CareShop state={state} onChange={setState} today="2026-10-07" />;
}
const shop = (start = START, mode: "always" | "never" = "always") => renderMotion(<Harness start={start} />, mode);
afterEach(() => { cleanup(); sound.play.mockClear(); sound.unlockAudio.mockClear(); sound.muted = false; vi.useRealTimers(); });

describe("shop rules, catalog, and CareShop", () => {
  it("enforces idempotent purchase, errors, slot equip/unequip, Seeds copy, and wearable fit on all mascots", () => {
    const first = purchase(START, "bucket-hat", "a1", "2026-10-07"); if (!first.ok) throw new Error("expected a purchase");
    const again = purchase(first.state, "bucket-hat", "a1", "2026-10-07"); const off = equip(START, "pin", null);
    expect([first.receipt, first.state.owned.includes("bucket-hat"), again.ok && again.replay, again.ok && again.state.balance,
      off.ok && off.state.equipped.pin, off.ok && off.state.rev, pendingSeeds(START), seeds(1), seeds(1250)]).toEqual([
      { actionId: "a1", itemId: "bucket-hat", price: 25, balance: 17 }, true, true, 17, undefined, 2, 2, "1 Seed", "1,250 Seeds",
    ]);
    expect(first.state.ledger[0]).toMatchObject({ kind: "purchase", delta: -25, status: "settled" });
    expect([purchase(first.state, "glasses", "a1", "2026-10-07"), purchase({ ...START, balance: 20 }, "sunglasses", "a2", "2026-10-07"),
      purchase(START, "leaf-pin", "a3", "2026-10-07"), purchase(START, "a-unicorn", "a4", "2026-10-07"),
      equip(START, "head", "bucket-hat"), equip(START, "eyes", "leaf-pin")]).toEqual([
      { ok: false, code: "action_conflict" }, { ok: false, code: "insufficient", short: 15 }, { ok: false, code: "owned" },
      { ok: false, code: "unknown_item" }, { ok: false, code: "not_owned" }, { ok: false, code: "wrong_slot" },
    ]);
    const slots = new Set(SLOTS.map((s) => s.slot));
    for (const item of SHOP_ITEMS) {
      if (item.slot === "care") expect(item.scene).toBeTruthy();
      else expect([slots.has(item.slot), item.places.length > 0]).toEqual([true, true]);
      expect(item.price).toBeGreaterThan(0);
    }
    for (const line of Object.values(LEDGER_COPY)) expect(line).not.toMatch(/\b(less|under|fast|skip|calorie)/i);
    for (const item of SHOP_ITEMS.filter((e) => !e.scene)) {
      for (const mascot of MASCOT_KEYS) {
        const places = placesFor(item, mascot);
        if (mascot === "peapod" && item.slot === "head") { expect(places).toBeNull(); continue; }
        expect(places, `${item.id} on ${mascot}`).not.toBeNull();
        for (const p of places ?? []) {
          const h = p.w / item.aspect; const inside = Math.min(768, p.y + h / 2) - Math.max(0, p.y - h / 2);
          expect(p.x > 0 && p.x < 768 && p.w > 0 && inside / h >= 0.5, `${item.id} on ${mascot}`).toBe(true);
        }
      }
    }
    for (const src of Object.values(LEAVES)) expect(publicAssetExists(src!)).toBe(true);
    for (const mascot of MASCOT_KEYS) {
      expect(publicAssetExists(MASCOTS[mascot].art.content)).toBe(true);
      if (mascot !== "sprout") expect(SHOP_CSS).toContain(`[data-mascot="${mascot}"]`);
    }
  });

  it("buys keeping focus Buy->Take off, speaks plural for mittens, blocks unaffordable, and toggles/previews/shows ledger", async () => {
    const v1 = shop(); await click(btn("Bucket hat, 25 Seeds"));
    expect([Boolean(screen.getByText("Balance after: 17 Seeds.")),
      Boolean(role("img", /wearing leaf pin, bucket hat/))]).toEqual([true, true]);
    const buyBtn = btn("Buy the bucket hat for 25 Seeds"); buyBtn.focus(); await click(buyBtn);
    expect([live(), Boolean(btn(/17 Seeds/)), Boolean(btn("Bucket hat, yours, on Sprout")), document.activeElement?.textContent])
      .toEqual(["The bucket hat is yours, and Sprout has it on. 17 Seeds.", true, true, "Take off"]); v1.unmount();

    const v2 = shop(); await click(btn("Mittens, 20 Seeds")); await click(btn("Buy the mittens for 20 Seeds"));
    expect(live()).toBe("The mittens are yours, and Sprout has them on. 22 Seeds."); v2.unmount();
    const v3 = shop({ ...START, balance: 3 }); await click(btn("Sunglasses, 35 Seeds"));
    expect([Boolean(screen.getByText("32 Seeds more to go.")), btn("Buy the sunglasses for 35 Seeds").disabled])
      .toEqual([true, true]); v3.unmount();

    const v4 = shop(); await click(btn("Leaf pin, yours, on Sprout")); await click(btn("Take off"));
    expect([live(), document.activeElement]).toEqual(["Sprout takes off the leaf pin.", btn("Leaf pin, yours")]);
    await click(btn("Leaf pin, yours")); await click(btn("Wear")); expect(live()).toBe("Sprout puts on the leaf pin.");
    const balance = btn(/42 Seeds\. Show recent Seeds/); expect(attr(balance, "aria-expanded")).toBe("false");
    await click(balance); const ledger = role("region", "Recent Seeds").textContent ?? "";
    expect([ledger.includes("A day recorded"), ledger.includes("tonight"), itemById("leaf-pin")?.name])
      .toEqual([true, true, "Leaf pin"]); v4.unmount();

    const v5 = shop({ ...START, owned: [...START.owned, "bucket-hat"] });
    await click(btn("Bucket hat, yours")); expect(live()).toBe("Sprout tries on the bucket hat.");
    await click(btn("Bucket hat, yours")); expect(live()).toBe(""); v5.unmount();
    shop({ ...START, ledger: [{ id: "r1", kind: "protein_goal", delta: 1, localDate: "2026-10-06", status: "reversed" }] });
    await click(btn(/Show recent Seeds/)); expect(role("region", "Recent Seeds").textContent).toContain("reversed, Oct 6");
  });

  it("chimes on purchase only when unmuted with motion, and handles massage scene lifecycle/timer cleanup", async () => {
    const buyHat = async (mode: "never" | "always") => {
      shop(START, mode); await click(btn("Bucket hat, 25 Seeds")); await click(btn("Buy the bucket hat for 25 Seeds"));
    };
    await buyHat("never"); expect(sound.play).toHaveBeenCalledWith("chime");
    cleanup(); sound.play.mockClear(); sound.unlockAudio.mockClear();
    sound.muted = true; await buyHat("never"); cleanup(); sound.muted = false; await buyHat("always");
    expect([sound.play.mock.calls.length, sound.unlockAudio.mock.calls.length]).toEqual([0, 0]);
    const bought = purchase(START, "massage", "m1", "2026-10-07"); if (!bought.ok) throw new Error("expected a purchase");
    expect([equip(bought.state, "care", "massage"), equip(bought.state, "head", "massage")])
      .toEqual([{ ok: false, code: "not_wearable" }, { ok: false, code: "not_wearable" }]);

    cleanup(); const v1 = shop(); await click(btn("Massage, 30 Seeds"));
    expect(role("img", "Sprout, wearing leaf pin")).toBeTruthy(); await click(btn("Buy the massage for 30 Seeds"));
    const dlg = role("dialog", "Care: Massage");
    expect([live(), dlg.textContent?.includes("Sprout feels brand new.")]).toEqual(["The massage is yours. 12 Seeds.", true]);
    const after = [...dlg.querySelectorAll("img")].find((img) => attr(img, "src")?.includes("massage-2"));
    expect(after?.parentElement?.style.opacity).toBe("1");
    await click(btn("Done")); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await click(btn("Play")); expect(role("dialog", "Care: Massage")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" }); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); v1.unmount();

    vi.useFakeTimers(); shop({ ...START, owned: [...START.owned, "massage"] }, "never");
    await click(btn("Massage, yours")); await click(btn("Play")); expect(role("dialog", "Care: Massage")).toBeTruthy();
    sound.play.mockClear(); await click(btn("Done")); act(() => { vi.advanceTimersByTime(5000); });
    expect(sound.play).not.toHaveBeenCalled();
  });
});
