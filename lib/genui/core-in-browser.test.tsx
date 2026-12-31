// @vitest-environment jsdom
/** The browser build swaps json-render's core for one without the prompt writer: the renderer must load and draw with it. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type * as JsonRender from "@json-render/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import * as standIn from "./core-in-browser";

const dist = path.dirname(createRequire(path.join(process.cwd(), "package.json")).resolve("@json-render/react"));
const CORE = "@json-render/core";

/** The installed renderer, with the stand-in where the browser build puts it. */
function browserBuild(): typeof JsonRender {
  const file = path.join(dist, "index.js"), real = createRequire(file), mod = { exports: {} };
  new Function("require", "module", "exports", readFileSync(file, "utf8"))((id: string) => (id === CORE ? standIn : real(id)), mod, mod.exports);
  return mod.exports as typeof JsonRender;
}
afterEach(cleanup);

describe("json-render without its prompt writer", () => {
  it("only the browser build gets the stand-in, and it has every name the renderer asks for", () => {
    expect(nextConfig.turbopack?.resolveAlias?.[CORE]).toEqual({ browser: "./lib/genui/core-in-browser.ts" });
    const imports = /import \{([^}]+)\} from "@json-render\/core"/g;
    const chunk = /from "\.\/(chunk-[^"]+)"/.exec(readFileSync(path.join(dist, "index.mjs"), "utf8"))![1]!;
    const asked = ["index.mjs", chunk].flatMap((file) => [...readFileSync(path.join(dist, file), "utf8").matchAll(imports)])
      .flatMap(([, names]) => names!.split(",").map((n) => n.trim().split(" as ")[0]!).filter(Boolean));
    expect(asked).toEqual(expect.arrayContaining(["defineSchema", "createStateStore", "resolveElementProps"]));
    expect(asked.filter((name) => !(name in standIn))).toEqual([]);
  });

  it("draws a spec, hides what the state hides, and hands on a press with a word from the state", async () => {
    const { ActionProvider, Renderer, StateProvider, ValidationProvider, VisibilityProvider } = browserBuild(), say = vi.fn();
    const registry: JsonRender.ComponentRegistry = {
      Card: ({ children }) => <section>{children}</section>,
      Button: ({ element, emit }) => <button onClick={() => emit("press")}>{(element.props as { label: string }).label}</button>,
    };
    const button = (label: string, visible?: { $state: string }) => ({ type: "Button", props: { label }, children: [], visible,
      on: { press: { action: "say", params: { text: { $state: "/answer" } } } } });
    render(<StateProvider initialState={{ answer: "Tofu", live: false }}><VisibilityProvider><ValidationProvider>
      <ActionProvider handlers={{ say }}><Renderer registry={registry} spec={{ root: "a", elements: {
        a: { type: "Card", props: {}, children: ["b", "c"] }, b: button("Send"), c: button("Old", { $state: "/live" }) } }} /></ActionProvider>
    </ValidationProvider></VisibilityProvider></StateProvider>);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Send"]);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() => expect(say.mock.calls).toEqual([[{ text: "Tofu" }]]));
  });
});
