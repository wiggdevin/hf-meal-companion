// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashStart from "@/components/coach/DashStart";
import { useCoachDockSubmit } from "@/components/coach/use-dock-submit";
import { attachedSource, attachSource, clearUnsent } from "@/components/dock/unsent";
import { extractSourceTitle, isProgramBuilderIntent, OPEN_PROGRAM_BUILDER_EVENT } from "@/lib/coach/program-intent";
import { askSource, fitsOneMessage, withSource, type SourceFlow } from "@/lib/coach/source";
import { aboutSpec } from "@/lib/genui/about";
import { GENUI_ACTIONS, GENUI_COMPONENTS, genUiCatalog } from "@/lib/genui/catalog";

afterEach(() => { cleanup(); clearUnsent(); });
const FLOWS: SourceFlow[] = ["swap", "basket", "today", "research", "plan"];
const BOWL = "Chicken breast · 320 g\nBrown rice · 180 g";
const tile = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("what Dash was opened from", () => {
  it("is built only from the catalog, and every question fits in one message with the longest text", () => {
    const long = askSource("A recipe with a name ".repeat(9), "Make this workout program. ".repeat(200), "swap");
    expect([long.title.length <= 80, long.text.length <= 1500, long.text.endsWith(" …")]).toEqual([true, true, true]);
    for (const flow of FLOWS) {
      const spec = aboutSpec({ ...long, flow });
      expect(genUiCatalog.validate(spec)).toMatchObject({ success: true });
      for (const el of Object.values(spec.elements)) {
        expect(GENUI_COMPONENTS[el.type as keyof typeof GENUI_COMPONENTS].props.safeParse(el.props).error).toBeUndefined();
        const press = el.on?.press as { action: keyof typeof GENUI_ACTIONS; params: { text?: string } } | undefined;
        if (!press) continue;
        expect(GENUI_ACTIONS[press.action].params.safeParse(press.params).error).toBeUndefined();
        const message = withSource(press.params.text ?? "", long);
        // The words of the recipe or the post are not the question, so they open nothing.
        expect([fitsOneMessage(message), isProgramBuilderIntent(message), extractSourceTitle(message)]).toEqual([true, false, long.title]);
      }
    }
    expect(isProgramBuilderIntent(withSource("Make me a program", long))).toBe(true);
  });

  it("shows the exact text, sends it with the tapped question once, and then goes", async () => {
    const send = vi.fn(() => false as boolean), Chat = () => (useCoachDockSubmit(send), null);
    attachSource(askSource("Rice bowl", BOWL, "basket"));
    render(<><Chat /><DashStart empty={false} tz="UTC" send={vi.fn()} disabled={false} /></>);
    expect(document.querySelector(".gen-source p")?.textContent).toBe(BOWL);
    fireEvent.click(tile(/Make a shopping list/)); await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await act(async () => {}); expect([attachedSource()?.title, Boolean(tile(/What could I swap/))]).toEqual(["Rice bowl", true]);
    send.mockReturnValue(true); fireEvent.click(tile(/Make a shopping list/));
    await waitFor(() => expect(document.querySelector(".gen-source")).toBeNull());
    expect(send).toHaveBeenLastCalledWith(`Make a shopping list from these ingredients. Let me review it before saving.\n\nSource · Rice bowl\n${BOWL}`);
    expect(attachedSource()).toBeNull();
  });

  it("builds a program from a workout without a question, also while Dash cannot answer", async () => {
    const opened = vi.fn(), hear = (e: Event) => { opened((e as CustomEvent).detail); };
    window.addEventListener(OPEN_PROGRAM_BUILDER_EVENT, hear);
    attachSource(askSource("Hill repeats", "Six climbs", "plan"));
    render(<DashStart empty tz="UTC" send={vi.fn()} disabled />);
    expect([tile(/Fit it into my week/).disabled, screen.queryByText("What caught your eye?")]).toEqual([true, null]);
    fireEvent.click(tile(/Build a program from this/));
    await waitFor(() => expect(opened).toHaveBeenCalledExactlyOnceWith({ source: { title: "Hill repeats" } }));
    window.removeEventListener(OPEN_PROGRAM_BUILDER_EVENT, hear);
    await waitFor(() => expect(screen.getByText("What caught your eye?")).toBeTruthy());
  });

  it("folds a long text, and opens it in place", () => {
    attachSource(askSource("Soup", Array.from({ length: 9 }, (_, i) => `Item ${i}`).join("\n"), "swap"));
    render(<DashStart empty={false} tz="UTC" send={vi.fn()} disabled={false} />);
    const text = document.querySelector<HTMLElement>(".gen-source p")!;
    expect([text.dataset.folded, screen.getByRole("button", { name: "Show all" }).getAttribute("aria-expanded")]).toEqual(["true", "false"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect([text.dataset.folded, screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")]).toEqual([undefined, "true"]);
  });
});
