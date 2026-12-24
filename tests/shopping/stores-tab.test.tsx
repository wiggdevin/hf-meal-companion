// @vitest-environment jsdom
/** Stores tab: "My store" is the store the open items name, never just the first saved one. */
import type { ReactNode } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StoresTab from "@/components/shopping/tabs/StoresTab";
import { bindReady, btn, clickBtn, fBtn, mkLine, mkStore, PERIOD, qBtn, qTxt, USER } from "./_s3_ui";

vi.mock("@/components/shopping/StoreMap", () => ({ default: ({ overlay }: { overlay?: ReactNode }) => <div>{overlay}</div> }));
beforeEach(() => bindReady(USER));
afterEach(cleanup);

it("offers Set as my store for the first saved store until an open item names one", async () => {
  const choose = vi.fn(async () => {});
  const at = (storePlaceIds: (string | null)[]) => <StoresTab period={PERIOD} lines={[]} windows={[]} today="2026-09-27" readComplete
    openLines={storePlaceIds.map((storePlaceId, i) => mkLine({ id: `l${i}`, storePlaceId }))} prices={{ status: "off", quotes: [] }}
    stores={[mkStore("a", "Alder", { lat: 1, lon: 1 }), mkStore("b", "Birch", { lat: 1, lon: 1 })]} onChooseStore={choose} />;
  const { rerender } = render(at([null, null]));
  expect(qTxt("My store")).toBeNull();
  clickBtn(/Alder$/); await act(async () => { (await fBtn("Set as my store")).click(); });
  expect(choose).toHaveBeenCalledWith("a");
  rerender(at(["b", null])); expect(qTxt("My store")?.closest("li")?.textContent).toContain("Birch");
  rerender(at([])); expect([btn("Close Alder details").tagName, qBtn("Set as my store"), qTxt("My store")]).toEqual(["BUTTON", null, null]);
});
