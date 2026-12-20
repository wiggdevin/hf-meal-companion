/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Sheet from "@/components/Sheet";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
import { readText } from "./_helpers";

afterEach(() => { cleanup(); __resetScrollLockForTests(); });
const showSheet = (title = "Pick", subtitle?: string, onClose = () => {}, child = <p>Body</p>) =>
  render(<Sheet title={title} subtitle={subtitle} onClose={onClose}>{child}</Sheet>);

function Opener() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" onClick={() => setOpen(true)}>Open picker</button>
    {open && <Sheet title="Pick" onClose={() => setOpen(false)}><button type="button">Choice</button></Sheet>}
  </>;
}

describe("Sheet modal pop-up (2026-10-03: no bottom sheets)", () => {
  it("renders a card with no drag handle and no bottom placement", () => {
    showSheet("Edit meal", "Lunch");
    const dialog = screen.getByRole("dialog", { name: "Edit meal" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.querySelector(".sheet-handle")).toBeNull();
    expect(dialog.querySelector(".bottom-0")).toBeNull();
    const card = dialog.querySelector<HTMLElement>(".sheet-surface");
    expect(card).not.toBeNull();
    expect(card?.style.top).toMatch(/px$/);
    expect(card?.style.transformOrigin).toMatch(/px/);
    expect(screen.getByText("Lunch")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(2);
  });
  it("sets its title in the display face, like every screen title (Kimi K1, 2026-10-04)", () => {
    showSheet("Conversations");
    expect(screen.getByRole("heading", { name: "Conversations", level: 2 }).className).toMatch(/\bfont-display\b/);
  });
  it("centres the card when nothing opened it", () => {
    showSheet();
    expect(screen.getByRole("dialog").querySelector("[data-popover-side]")?.getAttribute("data-popover-side")).toBe("center");
  });
  it("anchors to the button that opened it and returns focus there on close", () => {
    render(<Opener />);
    const trigger = screen.getByRole("button", { name: "Open picker" });
    trigger.getBoundingClientRect = () => ({ top: 100, bottom: 144, left: 40, right: 200, width: 160,
      height: 44, x: 40, y: 100, toJSON: () => ({}) });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog").querySelector<HTMLElement>(".sheet-surface")?.getAttribute("data-popover-side")).toBe("below");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it("closes on a tap outside and locks background scroll while open", () => {
    const onClose = vi.fn();
    const view = showSheet("Pick", undefined, onClose);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.click(screen.getByRole("dialog").querySelector<HTMLElement>(".sheet-popover-scrim")!);
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    expect(document.body.style.overflow).toBe("");
  });
  it("keeps Tab inside the card", () => {
    showSheet("Pick", undefined, () => {}, <button type="button">Only choice</button>);
    screen.getByRole("button", { name: "Only choice" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Close");
  });
  it("styles the surface as a rounded card on every corner, with no handle rule left", () => {
    const css = readText("app/globals.css");
    const surface = /\.sheet-surface\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(surface).toMatch(/border-radius:\s*28px;/);
    expect(surface).not.toMatch(/border-bottom:\s*0/);
    expect(css).not.toMatch(/\.sheet-handle\s*\{/);
    expect(css).not.toMatch(/translateY\(100%\)/);
  });
});
