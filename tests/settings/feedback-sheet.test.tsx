// @vitest-environment jsdom
/** Readiness audit 2026-11-17 A1: Send feedback sheet states, remembered screen, draft recovery, send race. */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import FeedbackCard, { FeedbackSheet } from "@/components/settings/FeedbackCard";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { feedbackScreen, type FeedbackBody } from "@/lib/feedback";
import { lastScreenBeforeSettings, noteScreen, readFeedbackDraft, type FeedbackOutcome } from "@/lib/feedback-client";

afterEach(cleanup);
function Harness({ send, screenPath = "/foods", withEdit = false }: {
  send: (body: FeedbackBody) => Promise<FeedbackOutcome>; screenPath?: string | null; withEdit?: boolean;
}) {
  const [draft, setDraft] = useState("");
  return <>
    <output data-testid="draft">{draft}</output>
    {withEdit && <button type="button" onClick={() => setDraft("second note")}>edit elsewhere</button>}
    <FeedbackSheet draft={draft} onDraft={setDraft} screen={screenPath} send={send} onClose={() => {}} />
  </>;
}
const textbox = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const sendBtn = () => screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
const typeAndSend = async (text: string) => {
  fireEvent.change(textbox(), { target: { value: text } });
  await act(async () => { fireEvent.click(sendBtn()); });
};

describe("FeedbackSheet and FeedbackCard", () => {
  it("closed card shows dialog trigger; remembers last screen before Settings; plain paths only", () => {
    const markup = renderToStaticMarkup(<FeedbackCard />);
    expect(markup).toContain("Send feedback"); expect(markup).toContain('aria-haspopup="dialog"');
    noteScreen("/foods"); noteScreen("/settings");
    expect([lastScreenBeforeSettings(), feedbackScreen("/foods?x=1#y"), feedbackScreen("not a path"), feedbackScreen(null)])
      .toEqual(["/foods", "/foods", null, null]);
  });
  it("idle disables Send until text is entered, caps at 2,000, names the question, and states readers", () => {
    render(<Harness send={vi.fn()} />);
    expect([sendBtn().disabled, textbox().maxLength]).toEqual([true, 2000]);
    expect(screen.getByText("0 / 2,000")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "What did you do, and what did you see?" })).toBeTruthy();
    expect(document.body.textContent).toContain("the people running this test can read it");
    expect(document.body.textContent).not.toContain("not shared with anyone else");
    fireEvent.change(textbox(), { target: { value: "hello" } });
    expect(sendBtn().disabled).toBe(false); expect(screen.getByText("5 / 2,000")).toBeTruthy();
  });
  it("sent shows thanks notice, trims payload, and clears the draft", async () => {
    const send = vi.fn(async (): Promise<FeedbackOutcome> => "sent");
    render(<Harness send={send} />); await typeAndSend("  The plan skipped lunch.  ");
    expect(send).toHaveBeenCalledWith({ message: "The plan skipped lunch.", screen: null, appBuild: null });
    expect(screen.getByText("Thanks. Your feedback was sent.")).toBeTruthy();
    expect(screen.getByTestId("draft").textContent).toBe("");
  });
  it.each<[string, () => Promise<FeedbackOutcome>, string]>([
    ["failed", async () => "failed", "Check your connection"],
    ["rate_limited", async () => "rate_limited", "Try again tomorrow"],
    ["signed_out", async () => "signed_out", "Sign in again"],
    ["thrown", async () => { throw new Error("offline"); }, ""],
  ])("failed (%s) shows alert and keeps the typed text", async (_, impl, words) => {
    render(<Harness send={vi.fn(impl)} />); await typeAndSend("Keep me");
    const alert = screen.getByRole("alert");
    if (words) expect(alert.textContent).toContain(words);
    expect([textbox().value, screen.getByTestId("draft").textContent, sendBtn().disabled]).toEqual(["Keep me", "Keep me", false]);
  });
  it("screen switch sends the path only when toggled on, and disables when absent", async () => {
    const send = vi.fn(async (): Promise<FeedbackOutcome> => "sent");
    render(<Harness send={send} screenPath="/foods" />);
    expect(screen.getByText('Sends "/foods" with your note.')).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "Include the screen I was on" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle); expect(toggle.getAttribute("aria-checked")).toBe("true");
    await typeAndSend("With screen"); expect(send).toHaveBeenCalledWith(expect.objectContaining({ screen: "/foods" }));
    cleanup(); render(<Harness send={vi.fn()} screenPath={null} />);
    expect((screen.getByRole("switch", { name: "Include the screen I was on" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("No other screen yet.")).toBeTruthy();
  });
});

describe("draft recovery and the send race", () => {
  afterEach(() => { unbindAccount(); sessionStorage.clear(); });
  const open = () => fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
  it("restores draft across remount for the same account only", () => {
    bindAccount("22222222-2222-4222-8222-222222222222");
    const first = render(<FeedbackCard />); open();
    fireEvent.change(textbox(), { target: { value: "Half a thought" } });
    first.unmount(); render(<FeedbackCard />); open();
    expect(textbox().value).toBe("Half a thought");
    cleanup(); unbindAccount(); bindAccount("33333333-3333-4333-8333-333333333333");
    expect(readFeedbackDraft()).toBe("");
  });
  it("keeps a newer draft edited during send and disables Cancel while sending", async () => {
    let finish: (o: FeedbackOutcome) => void = () => {};
    render(<Harness send={vi.fn(() => new Promise<FeedbackOutcome>((r) => { finish = r; }))} screenPath={null} withEdit />);
    await typeAndSend("first note");
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "edit elsewhere" }));
    await act(async () => { finish("sent"); });
    expect(screen.getByTestId("draft").textContent).toBe("second note");
  });
});
