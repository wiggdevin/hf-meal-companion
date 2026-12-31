// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AwardsButton from "./AwardsButton";
import CareLayer from "./CareLayer";
import { AWARDS } from "./awards";
import { equipCareItem, offeredItems, purchaseCareItem, readCareShop } from "./care-api";
import { noteOf } from "./useCare";
import type { ShopState } from "./shop/shop-state";
import { MASCOT_KEYS, SCENE_POSES, named, sceneArt } from "@/components/today/island/mascots";
import { attr, btn, clickBtn, publicAssetExists, qBtn, reduced, renderMotion, renderReduced,
  role } from "@/tests/helpers/coloc/components/today/_test-helpers";

const chosen = vi.hoisted(() => ({ mascot: "sprout" }));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => ({ userId: "u1", epoch: 1 }),
  accountFetch: (_h: unknown, url: string, init: RequestInit = {}) => fetch(url, init),
  accountJson: (_h: unknown, res: Response) => res.json(),
}));
vi.mock("@/components/today/island/well-pet", () => ({ useMascot: () => chosen.mascot, MASCOT_EVENT: "companion-changed" }));
vi.mock("@/components/today/care/sound", () => ({
  play: vi.fn(), unlockAudio: vi.fn(), readMuted: () => true, silence: vi.fn(), writeMuted: vi.fn(),
}));

const SHOP = { items: [{ id: "bucket-hat", slot: "head", price: 25 }, { id: "glasses", slot: "eyes", price: 30 },
  { id: "jetpack", slot: "body", price: 99 }], owned: ["glasses"], equipped: { eyes: "glasses", body: "jetpack" }, rev: 3, balance: 42 };
const POINTS = { balance: 42, pending: 2, recent: [{ id: "d1", kind: "day_recorded", delta: 2, localDate: "2026-10-07",
  status: "pending" }] };
const MESSAGES = { messages: [{ id: "m1", type: "accolade", payload: { key: "first-meal", version: 1 },
  createdAt: "2026-10-07T12:00:00Z", readAt: null, dismissedAt: null }] };
type Route = (url: string, init?: RequestInit) => unknown;
let calls: { url: string; init?: RequestInit }[] = [];
const serve = (route: Route) => { calls = []; vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  calls.push({ url, init }); const body = route(url, init);
  return body === undefined ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(body), { status: 200 });
})); };
const normal: Route = (url) => url === "/api/care/shop" ? SHOP : url.startsWith("/api/care/points?date=") ? POINTS
  : url.startsWith("/api/care/messages?") ? MESSAGES : url.startsWith("/api/care/") ? { ok: true } : undefined;
const layer = (mode: "always" | "never" = "always") =>
  renderMotion(<><button type="button">Elsewhere on Today</button><div><CareLayer active /></div></>, mode);
const elsewhere = () => screen.getByText("Elsewhere on Today").closest("button")!;
const srcsOf = (el: HTMLElement) => [...el.querySelectorAll("img")].map((i) => decodeURIComponent(attr(i, "src") ?? ""));
const live = () => document.querySelector("[aria-live=polite]")?.textContent;
beforeEach(() => { chosen.mascot = "sprout"; serve(normal); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("care routes, notes, CareLayer, and mascot scenes", () => {
  it("reads shop/Seeds filtering unknown items, fails quietly, maps purchase/equip, and parses notes", async () => {
    const shop = await readCareShop(); if (shop === "failed") throw new Error("expected a shop");
    expect([shop.state.balance, shop.state.equipped, shop.prices, offeredItems(shop.prices).map((i) => i.id)])
      .toEqual([42, { eyes: "glasses" }, { "bucket-hat": 25, glasses: 30 }, ["bucket-hat", "glasses"]]);
    expect(shop.state.ledger[0]).toMatchObject({ kind: "day_recorded", status: "pending" });
    serve(() => undefined); expect(await readCareShop()).toBe("failed");
    serve((url) => url === "/api/care/shop" ? { ...SHOP, balance: "lots" } : POINTS); expect(await readCareShop()).toBe("failed");

    const state: ShopState = { balance: 42, owned: [], equipped: {}, rev: 0, receipts: {}, ledger: [] };
    serve(() => ({ status: "applied", receipt: { actionId: "a1", itemId: "bucket-hat", price: 25, balance: 17 } }));
    const bought = await purchaseCareItem(state, "bucket-hat", "a1");
    expect([bought !== "failed" && bought.ok && bought.state.balance, JSON.parse(String(calls[0].init?.body)),
      /^\/api\/care\/purchase\?date=\d{4}-\d{2}-\d{2}$/.test(calls[0].url)]).toEqual([17, { itemId: "bucket-hat", actionId: "a1" }, true]);
    serve(() => ({ status: "insufficient", short: 8 }));
    expect(await purchaseCareItem(state, "bucket-hat", "a2")).toEqual({ ok: false, code: "insufficient", short: 8 });
    serve(() => ({ status: "conflict", equipped: {}, rev: 4 }));
    expect(await equipCareItem(state, "head", "bucket-hat")).toBe("conflict");

    const base = { id: "m", createdAt: "2026-10-07T12:00:00Z" };
    expect(noteOf({ ...base, type: "accolade", payload: { key: "first-meal" } })).toMatchObject({ type: "accolade" });
    expect([noteOf({ ...base, type: "accolade", payload: { key: "no-such-award" } }),
      noteOf({ ...base, type: "streak", payload: { text: "Five days.", days: [true, false] } }),
      noteOf({ ...base, type: "gossip", payload: { text: "hi" } })]).toEqual([null, null, null]);
  });

  it("opens modal shop with focus trap, keeps modal through fade, blocks bubbling, resets folded, plays awards", async () => {
    const v1 = layer("always"); const chip = await screen.findByRole("button", { name: "42 Seeds. Open Sprout's shop" });
    const order = calls.map((c) => c.url).filter((u) => u.startsWith("/api/care/points") || u === "/api/care/shop");
    expect([/^\/api\/care\/points/.test(order[0]), order[1]]).toEqual([true, "/api/care/shop"]);
    await act(async () => { fireEvent.click(chip); });
    const dialog = role("dialog", "Sprout's shop");
    expect([document.activeElement, attr(dialog, "aria-modal"), elsewhere().inert, Boolean(btn("Bucket hat, 25 Seeds")),
      qBtn(/Jetpack/)]).toEqual([dialog, "true", true, true, null]);
    const stops = [...dialog.querySelectorAll<HTMLElement>("button:not([disabled])")];
    stops[stops.length - 1].focus(); fireEvent.keyDown(document, { key: "Tab" }); expect(document.activeElement).toBe(stops[0]);
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(stops[stops.length - 1]);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Sprout's shop" })).toBeNull());
    await waitFor(() => expect([document.activeElement, elsewhere().inert]).toEqual([chip, false])); v1.unmount();

    const v2 = layer("never"); const chip2 = await screen.findByRole("button", { name: /Open Sprout's shop/ });
    await act(async () => { fireEvent.click(chip2); }); fireEvent.keyDown(document, { key: "Escape" });
    expect(elsewhere().inert).toBe(true);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Sprout's shop" })).toBeNull());
    await waitFor(() => expect([elsewhere().inert, document.activeElement]).toEqual([false, chip2])); v2.unmount();

    const fold = vi.fn(), v3 = renderReduced(<div onClick={fold} onPointerDown={fold}><CareLayer active /></div>);
    const chip3 = await screen.findByRole("button", { name: /Open Sprout's shop/ });
    await act(async () => { fireEvent.click(chip3); });
    const d3 = role("dialog", "Sprout's shop"); fireEvent.pointerDown(d3); fireEvent.click(d3); expect(fold).not.toHaveBeenCalled();
    serve(() => undefined); await act(async () => { clickBtn("Bucket hat, 25 Seeds"); });
    await act(async () => { clickBtn("Buy the bucket hat for 25 Seeds"); });
    expect(role("dialog", "Sprout's shop")).toBeTruthy(); v3.unmount();

    serve(normal); const v4 = renderReduced(<CareLayer active />); await screen.findByRole("button", { name: "Watch" });
    v4.rerender(reduced(<CareLayer active={false} />)); serve(() => undefined); v4.rerender(reduced(<CareLayer active />));
    await act(async () => { await Promise.resolve(); });
    expect([qBtn("Watch"), qBtn(/Open Sprout's shop/)]).toEqual([null, null]); v4.unmount();

    serve(normal); const v5 = layer(); const chip5 = await screen.findByRole("button", { name: /Open Sprout's shop/ });
    const watch5 = await screen.findByRole("button", { name: "Watch" });
    await act(async () => { fireEvent.click(watch5); });
    expect([attr(role("dialog", /Award: First meal/), "aria-modal"), elsewhere().inert]).toEqual(["true", true]);
    await act(async () => { clickBtn("Done"); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Award/ })).toBeNull());
    expect([document.activeElement, elsewhere().inert,
      calls.some((c) => c.url === "/api/care/accolades/seen" && String(c.init?.body).includes("first-meal")),
      calls.some((c) => c.url === "/api/care/messages/m1/read")]).toEqual([chip5, false, true, true]); v5.unmount();

    serve(() => undefined); const v6 = layer(); await act(async () => { await Promise.resolve(); });
    expect([qBtn(/Seeds/), qBtn("Watch")]).toEqual([null, null]); v6.unmount();
    calls = []; render(<CareLayer active={false} />); expect(calls).toHaveLength(0);
  });

  it("lists the awards on the tap: earned ones with their day, open ones with what earns them, and never the weight award", async () => {
    let up = false;
    const accolade = (key: string, earnedAt: string, evidence: unknown = {}) => ({ key, version: 1, earnedAt, evidence, seenAt: null });
    serve((url) => up && url.startsWith("/api/care/accolades?date=") ? { accolades: [
      accolade("workout-pair", "2025-10-07T12:00:00Z", { day: "2025-10-03" }), accolade("seven-days", "2025-10-07T12:00:00Z", { activeDates: 7 }),
      accolade("weight-milestone", "2025-10-07T12:00:00Z")] } : undefined);
    chosen.mascot = "blueberry"; renderReduced(<AwardsButton />); expect(calls).toHaveLength(0);
    clickBtn("Awards");
    const sheet = await screen.findByRole("dialog", { name: "Awards" });
    await within(sheet).findByText("Your awards did not load.");
    up = true; await act(async () => { fireEvent.click(within(sheet).getByRole("button", { name: "Try again" })); });
    const rows = (name: string) => within(within(sheet).getByRole("list", { name })).getAllByRole("listitem").map((li) => li.textContent);
    expect(rows("Earned")).toEqual(["Seven days togetherA week of days recorded with Blu.Oct 7, 2025", "Two in a rowTwo workout days in a row.Oct 3, 2025"]);
    const open = rows("Still open");
    expect([open.length, open.includes("Ten workoutsAny ten days with a workout."), open.includes("A note keptThe first note you keep on a meal or a workout.")])
      .toEqual([AWARDS.length - 3, true, true]);
    expect(sheet.textContent).not.toMatch(/weight|milestone|Seeds|streak/i);
  });

  it("resolves mascot scene art/names, renders massage/DressedSprout, handles Pod hat incompatibility, clears stale live", async () => {
    expect([sceneArt("sprout", "fishing"), sceneArt("sprout", "massage-1"), sceneArt("sprout", "bucket-pour"),
      sceneArt("sprout", "award-workout-flex"), named("Sprout's pond", "blueberry"), named("Sprout skips a pebble.", "mushroom"),
      named("A sprout of moss. Sprout waves.", "peapod"), named("Sprout waves.", "sprout")]).toEqual([
      "/pet/scene/sprout-fishing.webp", "/pet/care/massage-1.webp", "/pet/water/sprout-bucket-pour.webp",
      "/pet/awards/sprout-workout-flex.webp", "Blu's pond", "Button skips a pebble.", "A sprout of moss. Pod waves.", "Sprout waves.",
    ]);
    expect(MASCOT_KEYS.flatMap((m) => SCENE_POSES.map((p) => sceneArt(m, p))).filter((s) => !publicAssetExists(s))).toEqual([]);

    chosen.mascot = "blueberry";
    const { default: CareScenePlayer } = await import("@/components/today/care/CareScenePlayer");
    const v1 = renderReduced(<CareScenePlayer scene="massage" onClose={() => {}} />); const srcs = srcsOf(v1.container);
    expect([srcs.some((s) => s.includes("/pet/mascots/blueberry/scene/massage-2.webp")),
      srcs.some((s) => s.includes("/pet/care/")), screen.getAllByText("Blu feels brand new.").length > 0]).toEqual([true, false, true]);
    v1.unmount();

    const { default: DressedSprout } = await import("@/components/today/care/shop/DressedSprout");
    const blu = renderReduced(<DressedSprout wearing={{ head: "knitted-hat", legs: "shorts" }} mascot="blueberry" label="Blu" />);
    const bs = srcsOf(blu.container);
    expect([bs.some((s) => s.includes("/pet/mascots/blueberry/content.webp")), bs.some((s) => s.includes("/pet/shop/knitted-hat.webp")),
      bs.some((s) => s.includes("/pet/shop/blueberry-leaf.webp")), bs.some((s) => s.includes("/pet/shop/sprout-leaf.webp")),
      attr(blu.container.querySelector('[data-mascot="blueberry"] img'), "src")?.includes("shorts")])
      .toEqual([true, true, true, false, true]); blu.unmount();
    const pod = renderReduced(<DressedSprout wearing={{ head: "knitted-hat", legs: "shorts" }} mascot="peapod" label="Pod" />);
    const ps = srcsOf(pod.container);
    expect([ps.some((s) => s.includes("knitted-hat") || s.includes("-leaf.")),
      ps.some((s) => s.includes("/pet/shop/shorts.webp"))]).toEqual([false, true]); pod.unmount();

    const { default: CareShop } = await import("@/components/today/care/shop/CareShop");
    const base = { balance: 42, owned: ["leaf-pin", "bucket-hat"], equipped: { pin: "leaf-pin", head: "bucket-hat" },
      rev: 1, receipts: {}, ledger: [] };
    const v2 = renderReduced(<CareShop state={base as never} onChange={() => {}} today="2026-10-07" />);
    expect([Boolean(role("img", "Blu, wearing leaf pin, bucket hat")), attr(btn(/^Leaf pin/), "aria-label"),
      decodeURIComponent(attr(btn(/^Massage/).querySelector("img"), "src") ?? "").includes("/pet/mascots/blueberry/scene/massage-1.webp")])
      .toEqual([true, "Leaf pin, yours, on Blu", true]);
    clickBtn(/^Leaf pin/);
    expect([Boolean(btn("Take off")), screen.getAllByText("Blu has it on.").length > 0]).toEqual([true, true]);
    chosen.mascot = "peapod"; v2.rerender(reduced(<CareShop state={base as never} onChange={() => {}} today="2026-10-07" />));
    expect([Boolean(role("img", "Pod, wearing leaf pin")), attr(btn(/^Bucket hat/), "aria-label")]).toEqual([true, "Bucket hat, yours"]);
    clickBtn(/^Bucket hat/); expect([qBtn("Take off"), qBtn("Wear"), live()]).toEqual([null, null, "Pod cannot wear the bucket hat."]);
    expect(screen.getAllByText("Yours. Pod cannot wear it; your other companions can.").length).toBeGreaterThan(0); v2.unmount();

    const start = { balance: 42, owned: [], equipped: {}, rev: 1, receipts: {}, ledger: [] };
    const after = { ...start, balance: 17, owned: ["knitted-hat"] };
    const purchase = vi.fn(async () => ({ ok: true, state: after, receipt: { balance: 17 } }));
    const equip = vi.fn(); const onChange = vi.fn();
    const v3 = renderReduced(<CareShop state={start as never} onChange={onChange} today="2026-10-07"
      rules={{ purchase, equip } as never} />);
    clickBtn(/^Knitted hat/);
    expect(screen.getAllByText("Pod cannot wear it; your other companions can.").length).toBeGreaterThan(0);
    await act(async () => { clickBtn(/^Buy the knitted hat/); });
    expect([purchase.mock.calls.length, equip.mock.calls.length, onChange.mock.calls, live()]).toEqual([
      1, 0, [[after]], "The knitted hat is yours. Pod cannot wear it; your other companions can. 17 Seeds.",
    ]); v3.unmount();

    chosen.mascot = "sprout";
    const s2 = { balance: 42, owned: ["leaf-pin"], equipped: { pin: "leaf-pin" }, rev: 1, receipts: {}, ledger: [] };
    const v4 = renderReduced(<CareShop state={s2 as never} onChange={() => {}} today="2026-10-07" />);
    clickBtn(/^Bucket hat/); expect(live()).toBe("Sprout tries on the bucket hat.");
    chosen.mascot = "blueberry"; v4.rerender(reduced(<CareShop state={s2 as never} onChange={() => {}} today="2026-10-07" />));
    expect(live()).toBe("");
    chosen.mascot = "sprout"; v4.rerender(reduced(<CareShop state={s2 as never} onChange={() => {}} today="2026-10-07" />));
    expect(live()).toBe("");
  });
});
