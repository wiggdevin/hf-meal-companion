// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import Disclosure, { DisclosurePanel } from "@/components/ui/Disclosure";
import GlassSelect from "./GlassSelect";
import { attr, btn, qRole, reduced, renderReduced, role } from "@/tests/helpers/coloc/components/ui/_test-helpers";

const toggle = (name: string) => btn(new RegExp(name));
const panelOf = (button: HTMLElement) => document.getElementById(button.getAttribute("aria-controls")!)!;
const options = [{ value: "any", label: "Any" }, { value: "none", label: "No cooking" },
  { value: "minimal", label: "Minimal", disabled: true }];
afterEach(cleanup);

describe("Disclosure and GlassSelect", () => {
  it("Disclosure toggles natively/reduced, folds inertly, handles beforematch, controlled, SSR, row, keepMounted=false", async () => {
    const v1 = render(<Disclosure title="Other foods" aside="3 foods"><p>body</p></Disclosure>);
    const b1 = toggle("Other foods");
    expect([b1.tagName, attr(b1, "type"), attr(b1, "aria-expanded"), b1.textContent?.includes("3 foods"),
      Boolean(b1.closest(".shell")), panelOf(b1).hidden, panelOf(b1).textContent])
      .toEqual(["BUTTON", "button", "false", true, true, true, "body"]); v1.unmount();
    const v2 = renderReduced(<Disclosure title="Advanced targets"><p>fields</p></Disclosure>);
    const b2 = toggle("Advanced targets"); b2.focus(); expect(document.activeElement).toBe(b2);
    fireEvent.click(b2); expect([attr(b2, "aria-expanded"), panelOf(b2).hidden]).toEqual(["true", false]);
    fireEvent.click(b2); expect([attr(b2, "aria-expanded"), panelOf(b2).hidden]).toEqual(["false", true]); v2.unmount();

    const v3 = render(<Disclosure title="T" defaultOpen><p>x</p></Disclosure>);
    const b3 = toggle("T"); fireEvent.click(b3); const p3 = panelOf(b3);
    expect([p3.hidden, p3.hasAttribute("inert")]).toEqual([false, true]);
    await waitFor(() => expect(p3.hidden).toBe(true), { timeout: 3000 }); v3.unmount();
    const onOpenChange = vi.fn();
    const v4 = renderReduced(<Disclosure title="T" onOpenChange={onOpenChange}><p>needle</p></Disclosure>);
    const b4 = toggle("T"), p4 = panelOf(b4), body4 = p4.firstElementChild as HTMLElement;
    act(() => { p4.dispatchEvent(new Event("beforematch")); });
    expect([attr(b4, "aria-expanded"), onOpenChange.mock.calls]).toEqual(["true", [[true]]]);
    fireEvent.click(b4); expect(attr(b4, "aria-expanded")).toBe("false");
    await waitFor(() => expect(p4.hidden).toBe(true)); expect([p4.style.height, body4.style.opacity]).toEqual(["0px", "0"]); v4.unmount();
    const v5 = renderReduced(<Disclosure title="T" open={false} onOpenChange={() => {}}><p>needle</p></Disclosure>);
    const p5 = panelOf(toggle("T")), body5 = p5.firstElementChild as HTMLElement;
    act(() => { p5.dispatchEvent(new Event("beforematch")); }); expect(p5.style.height).toBe("auto");
    await waitFor(() => expect(p5.style.height).not.toBe("auto"));
    expect([body5.style.opacity !== "1", attr(toggle("T"), "aria-expanded")]).toEqual([true, "false"]); v5.unmount();

    const oc2 = vi.fn(), v6 = renderReduced(<Disclosure title="T" open={false} onOpenChange={oc2}>x</Disclosure>);
    fireEvent.click(toggle("T")); expect([oc2.mock.calls, attr(toggle("T"), "aria-expanded")]).toEqual([[[true]], "false"]);
    v6.rerender(reduced(<Disclosure title="T" open onOpenChange={oc2}>x</Disclosure>));
    expect(attr(toggle("T"), "aria-expanded")).toBe("true"); v6.unmount();
    const closed = renderToStaticMarkup(<Disclosure title="T"><p>body</p></Disclosure>);
    const open = renderToStaticMarkup(<Disclosure title="T" defaultOpen>x</Disclosure>);
    expect([closed.includes('aria-expanded="false"'), /hidden=""[^>]*>.*<p>body<\/p>/.test(closed),
      closed.includes("disclosure-chevron"), open.includes('aria-expanded="true"'), / hidden=/.test(open)])
      .toEqual([true, true, true, true, false]);
    const row = render(<Disclosure variant="row" size="sm" divider title="Preparation" aside="10 min">x</Disclosure>);
    const rb = toggle("Preparation");
    expect([rb.className.includes("min-h-11"), Boolean(rb.parentElement?.className.includes("border-hairline"))])
      .toEqual([true, true]); row.unmount();
    const dp = renderReduced(<DisclosurePanel id="p" open={false} keepMounted={false}>inside</DisclosurePanel>);
    expect(screen.queryByText("inside")).toBeNull();
    dp.rerender(reduced(<DisclosurePanel id="p" open keepMounted={false}>inside</DisclosurePanel>));
    expect(screen.getByText("inside")).toBeTruthy();
    dp.rerender(reduced(<DisclosurePanel id="p" open={false} keepMounted={false}>inside</DisclosurePanel>));
    await waitFor(() => expect(screen.queryByText("inside")).toBeNull());
  });

  it("GlassSelect selects by click/keyboard, disables, nests in dialog, shows Choose, avoids page scroll, traps Escape", () => {
    const change = vi.fn();
    const v1 = render(<form><GlassSelect aria-label="Cooking effort" name="effort" value="any"
      onChange={change} options={options} /></form>);
    const t1 = role("combobox", "Cooking effort"); fireEvent.click(t1);
    expect([attr(t1, "aria-expanded"), Boolean(role("listbox", "Cooking effort"))]).toEqual(["true", true]);
    fireEvent.click(role("option", "Minimal")); expect(change).not.toHaveBeenCalled();
    fireEvent.click(role("option", "No cooking"));
    expect([change.mock.calls, attr(t1, "aria-expanded")]).toEqual([[["none"]], "false"]);
    v1.rerender(<form><GlassSelect aria-label="Cooking effort" name="effort" value="none" onChange={change} options={options} /></form>);
    expect((document.querySelector('input[name="effort"]') as HTMLInputElement).value).toBe("none"); v1.unmount();
    change.mockClear(); const v2 = render(<GlassSelect aria-label="Cooking effort" value="any" onChange={change} options={options} />);
    const t2 = role("combobox"); fireEvent.keyDown(t2, { key: "ArrowDown" }); fireEvent.keyDown(t2, { key: "ArrowDown" });
    expect(attr(t2, "aria-activedescendant")).toContain("-1"); fireEvent.keyDown(t2, { key: "ArrowDown" });
    expect(attr(t2, "aria-activedescendant")).toContain("-0"); fireEvent.keyDown(t2, { key: "ArrowDown" });
    fireEvent.keyDown(t2, { key: "Enter" }); expect(change).toHaveBeenCalledWith("none");
    fireEvent.keyDown(t2, { key: " " }); fireEvent.keyDown(t2, { key: "Escape" });
    expect(attr(t2, "aria-expanded")).toBe("false"); v2.unmount();

    const v3 = render(<GlassSelect aria-label="Cooking effort" value="any" onChange={() => {}} options={options} disabled />);
    fireEvent.click(role("combobox")); expect(qRole("listbox")).toBeNull(); v3.unmount();
    const v4 = render(<div role="dialog" aria-modal="true"><GlassSelect aria-label="Meal" value="any"
      onChange={() => {}} options={options} /></div>);
    fireEvent.click(role("combobox")); expect(role("dialog").contains(role("listbox"))).toBe(true); v4.unmount();
    const v5 = render(<GlassSelect aria-label="Cooking effort" value="missing" name="effort" onChange={() => {}} options={options} />);
    const t5 = role("combobox");
    expect([t5.textContent?.includes("Choose"), (document.querySelector('input[name="effort"]') as HTMLInputElement).value])
      .toEqual([true, "missing"]);
    fireEvent.click(t5); expect(fireEvent.mouseDown(role("option", "No cooking"))).toBe(false); v5.unmount();
    const intoView = vi.fn(), orig = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = intoView;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      const many = Array.from({ length: 30 }, (_, i) => ({ value: `v${i}`, label: `Choice ${i}` }));
      const v6 = render(<GlassSelect aria-label="Long" value="v25" onChange={() => {}} options={many} />);
      const t6 = role("combobox"); fireEvent.click(t6); fireEvent.keyDown(t6, { key: "End" }); fireEvent.keyDown(t6, { key: "Home" });
      expect([intoView.mock.calls.length, scrollTo.mock.calls.length,
        ["", "fixed"].includes(role("listbox").style.position)]).toEqual([0, 0, true]); v6.unmount();
    } finally { Element.prototype.scrollIntoView = orig; scrollTo.mockRestore(); }
    const outer = vi.fn();
    render(<div onKeyDown={outer}><GlassSelect aria-label="Cooking effort" value="none" onChange={() => {}} options={options} /></div>);
    const t7 = role("combobox"); expect([t7.textContent?.includes("\u2304"), Boolean(t7.querySelector("svg"))]).toEqual([false, true]);
    fireEvent.click(t7);
    expect([Boolean(role("option", "No cooking").querySelector("svg")), role("option", "Any").querySelector("svg"),
      attr(t7, "aria-activedescendant")?.includes("-1")]).toEqual([true, null, true]);
    fireEvent.keyDown(t7, { key: "Escape" }); expect([outer.mock.calls.length, attr(t7, "aria-expanded")]).toEqual([0, "false"]);
  });
});
