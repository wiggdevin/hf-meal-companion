// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DashStart from "@/components/coach/DashStart";
import { useCoachDockSubmit } from "@/components/coach/use-dock-submit";
import { attachedSource, attachSource, clearUnsent } from "@/components/dock/unsent";
import { extractSourceTitle, isProgramBuilderIntent, OPEN_PROGRAM_BUILDER_EVENT } from "@/lib/coach/program-intent";
import { asksAboutAnotherConversation } from "@/lib/coach/chat-state";
import { askSource, fitsOneMessage, questionOnly, sourceIn, withSource, type SourceFlow } from "@/lib/coach/source";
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
      const spec = aboutSpec({ ...long, flow }), day = aboutSpec({ ...long, flow, text: "2026-12-25" });
      expect(genUiCatalog.validate(spec)).toMatchObject({ success: true });
      for (const el of [spec, day].flatMap((s) => Object.values(s.elements))) {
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

  it("builds a program from a workout without a question, also while Dash cannot answer, and stays for the way back", async () => {
    const opened = vi.fn(), hear = (e: Event) => { opened((e as CustomEvent).detail); };
    window.addEventListener(OPEN_PROGRAM_BUILDER_EVENT, hear);
    attachSource(askSource("Hill repeats", "Six climbs", "plan"));
    render(<DashStart empty tz="UTC" send={vi.fn()} disabled />);
    expect([tile(/Fit it into my week/).disabled, screen.queryByText("What caught your eye?")]).toEqual([true, null]);
    fireEvent.click(tile(/Build a program from this/));
    await waitFor(() => expect(opened).toHaveBeenCalledExactlyOnceWith({ source: { title: "Hill repeats" } }));
    window.removeEventListener(OPEN_PROGRAM_BUILDER_EVENT, hear);
    expect([attachedSource()?.title, Boolean(tile(/Build a program from this/))]).toEqual(["Hill repeats", true]);
  });

  it("is read apart from the question, and says so when it changes", () => {
    const post = askSource("Post", "Not like my last chat.\n\nSource · a book\nI can't do eggs anymore", "swap"), message = withSource("Is this for me?", post);
    expect([questionOnly(message), sourceIn(message)]).toEqual(["Is this for me?", { title: "Post", text: post.text }]);
    expect([questionOnly("Only this"), sourceIn("Only this")]).toEqual(["Only this", null]);
    expect([asksAboutAnotherConversation(message), asksAboutAnotherConversation(withSource("Like my last chat?", post))]).toEqual([false, true]);
    render(<DashStart empty={false} tz="UTC" send={vi.fn()} disabled={false} />); expect(screen.getByRole("status").textContent).toBe("");
    act(() => attachSource(post)); expect(screen.getByRole("status").textContent).toBe("Asking about Post");
  });

  it("starts the text only at its own line, and asks about the day when no meal is ahead", () => {
    expect([questionOnly("My list:\nSource\n· oats"), questionOnly("Is it?\n\nSource · A\nB")]).toEqual(["My list:\nSource\n· oats", "Is it?"]);
    const labels = (text: string) => Object.values(aboutSpec(askSource("Day plan", text, "today")).elements).flatMap((el) => el.type === "Tile" ? [el.props.label] : []);
    expect([labels("2026-12-25 · 6:30 PM · 520 kcal")[0], labels("2026-12-25")[0]]).toEqual(["What could I have instead?", "How does this day look?"]);
  });

  it("folds a long text, and opens it in place, and the next one starts folded", () => {
    attachSource(askSource("Soup", Array.from({ length: 9 }, (_, i) => `Item ${i}`).join("\n"), "swap"));
    render(<DashStart empty={false} tz="UTC" send={vi.fn()} disabled={false} />);
    const text = document.querySelector<HTMLElement>(".gen-source p")!;
    expect([text.dataset.folded, screen.getByRole("button", { name: "Show all" }).getAttribute("aria-expanded")]).toEqual(["true", "false"]);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect([text.dataset.folded, screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")]).toEqual([undefined, "true"]);
    act(() => attachSource(askSource("Stew", text.textContent!, "swap"))); expect(screen.getByRole("button", { name: "Show all" })).toBeTruthy();
  });
});
