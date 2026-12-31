// @vitest-environment jsdom
/** The browser build gets a part of leaflet: the store map must look and work the same with it, and ask for nothing more. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import whole from "leaflet";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import type { PlaceStore } from "@/lib/shopping/contracts";
import parts from "./leaflet-in-browser";

vi.mock("leaflet/dist/leaflet.css", () => ({}));
afterEach(() => { cleanup(); vi.doUnmock("leaflet"); vi.resetModules(); });

const ROOT = path.resolve(__dirname, "../..");
const stores: PlaceStore[] = [1, 2, 3].map((i) => ({ id: `s${i}`, name: `Store ${i}`, lat: 37.76 + i / 1000, lon: -122.42, distanceM: 300 * i }));

/** The store map, drawn with one of the two: its markup, what moves it, and the stores that a tap and a key pick. */
async function drawn(lib: typeof whole) {
  vi.resetModules(); vi.doMock("leaflet", () => ({ default: lib }));
  const opened = vi.spyOn(lib, "map"), pick = vi.fn();
  const { default: StoreMap } = await import("@/components/shopping/StoreMap");
  const { container } = render(<StoreMap center={{ lat: 37.76, lon: -122.42 }} stores={stores} mainId="s1" secondId="s2" onPick={pick} />);
  const map = opened.mock.results[0]!.value as Record<string, { enabled?: () => boolean }>, html = container.innerHTML;
  const moves = ["dragging", "touchZoom", "doubleClickZoom", "scrollWheelZoom", "boxZoom", "keyboard", "tapHold"].map((name) => [name, map[name]?.enabled?.()]);
  fireEvent.click(screen.getByRole("button", { name: "Store 3" }));
  fireEvent.keyDown(screen.getByRole("button", { name: "Store 2" }), { key: "Enter", keyCode: 13 });
  const picked = pick.mock.calls.map(([store]) => (store as PlaceStore).id);
  cleanup();
  return { html, moves, picked };
}

describe("leaflet in the browser build", () => {
  it.each([["a phone", true], ["a computer", false]])("draws the store map on %s as the whole package does", async (_on, touch) => {
    expect(nextConfig.turbopack?.resolveAlias?.leaflet).toEqual({ browser: "./lib/maps/leaflet-in-browser.ts" });
    if (!touch) delete (window as { ontouchstart?: unknown }).ontouchstart;
    expect("ontouchstart" in window).toBe(touch);
    const [ours, theirs] = [await drawn(parts as unknown as typeof whole), await drawn(whole)];
    expect(ours).toEqual(theirs);
    expect(ours.html.includes("leaflet-control-zoom-in")).toBe(!touch);
    expect(ours.moves).toEqual(expect.arrayContaining([["dragging", !touch], ["touchZoom", true], ["scrollWheelZoom", false], ["keyboard", true]]));
    expect(ours.picked).toEqual(["s3", "s2"]);
  });

  it("has every part that the app asks for", () => {
    const code = ["app", "components", "lib"]
      .flatMap((dir) => readdirSync(path.join(ROOT, dir), { recursive: true, encoding: "utf8" }).map((f) => path.join(ROOT, dir, f)))
      .filter((f) => /\.tsx?$/.test(f) && !/\.(test|d)\.tsx?$/.test(f)).map((f) => readFileSync(f, "utf8"))
      .filter((text) => /from ["']leaflet["']|import\(["']leaflet["']\)/.test(text));
    expect(code.length).toBeGreaterThan(0);
    const asked = code.flatMap((text) => [...text.matchAll(/\bL\.([a-z]\w*)/g)].map(([, name]) => name!));
    expect(asked).toEqual(expect.arrayContaining(["map", "marker"]));
    expect(asked.filter((name) => !(name in parts))).toEqual([]);
    expect(code.filter((text) => /import (?!L from|type)[^;]*from ["']leaflet["']|\.(bind|open|close|toggle|unbind)(Popup|Tooltip)\b/.test(text))).toEqual([]);
  });
});
