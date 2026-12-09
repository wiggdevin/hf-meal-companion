// @vitest-environment jsdom
// Browser walk 2026-12-08 E2E-4: with the coach off (COACH_ENABLED unset, a real shipping state),
// the dock's ask field still sent. On /coach the question was parked for a chat that never mounts
// and the draft cleared; on Today it opened the chat overlay, which posted to a 404. With the coach
// off the field sends nothing, keeps the typed text and says the assistant is unavailable. The tray's
// own ways in (Camera, Upload, Chat) are gone too; Weigh in writes no chat turn and stays (PR #300 review).

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar from "@/components/TabBar";
import { clearCoachDockText, COACH_DOCK_SUBMIT_EVENT } from "@/components/coach/use-dock-submit";

const nav = vi.hoisted(() => ({ path: "/coach", push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
}));
vi.mock("@/components/dock/ChatOverlay", () => ({
  default: () => <div role="dialog" aria-label="Chat with High Frequency" />,
}));
vi.mock("@/components/CapabilitiesProvider", () => ({
  useCapabilities: () => ({ coach: false, scan: false, captureMethods: ["photo"] }),
}));

const sent: string[] = [];
const onSubmit = (event: Event) => { sent.push((event as CustomEvent<{ text: string }>).detail.text); };

afterEach(() => {
  cleanup();
  clearCoachDockText();
  sent.length = 0;
  window.removeEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
  nav.path = "/coach";
});

const field = () => screen.getByRole("searchbox", { name: "Ask High Frequency" }) as HTMLTextAreaElement;
const unavailable = "High Frequency is unavailable right now. Try again in a minute.";

describe("the dock's ask field with the coach off (browser walk E2E-4)", () => {
  it("keeps the draft on /coach and says the assistant is unavailable", () => {
    window.addEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
    render(<TabBar />);
    fireEvent.change(field(), { target: { value: "how much protein is left today?" } });
    fireEvent.keyDown(field(), { key: "Enter" });

    expect(field().value).toBe("how much protein is left today?");
    expect(sent).toEqual([]);
    expect(screen.getByRole("status").textContent).toBe(unavailable);
  });

  it("keeps the draft on Today and opens no chat that would post to the coach", () => {
    nav.path = "/";
    window.addEventListener(COACH_DOCK_SUBMIT_EVENT, onSubmit);
    render(<TabBar />);
    fireEvent.click(screen.getByRole("button", { name: "Ask High Frequency" }));
    fireEvent.change(field(), { target: { value: "what should I eat for dinner" } });
    fireEvent.keyDown(field(), { key: "Enter" });

    expect(field().value).toBe("what should I eat for dinner");
    expect(sent).toEqual([]);
    expect(screen.queryByRole("dialog", { name: "Chat with High Frequency" })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe(unavailable);
  });

  it("offers only Weigh in from the attach tray, even with photo capture on", () => {
    nav.path = "/";
    render(<TabBar />);
    fireEvent.click(screen.getByRole("button", { name: "Ask High Frequency" }));
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    const tray = screen.getByRole("group", { name: "Add to your question" });

    expect(Array.from(tray.querySelectorAll("button"), (tile) => tile.getAttribute("aria-label")))
      .toEqual(["Weigh in"]);
    expect(screen.queryByRole("dialog", { name: "Chat with High Frequency" })).toBeNull();
  });
});
