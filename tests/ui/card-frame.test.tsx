// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CardFrame, { resolveCardFace } from "@/components/ui/CardFrame";
import { expectClasses } from "./_harness";

afterEach(cleanup);
const faceOf = (el: Element) => (el.classList.contains("surface") ? el : el.querySelector(".surface"))!;
const hasCls = (el: Element, cls: string) => el.classList.contains(cls);

describe("CardFrame", () => {
  it("maps each size to one size class, md by default", () => {
    for (const size of ["sm", "md", "lg"] as const) {
      expect(hasCls(faceOf(render(<CardFrame size={size} title={size} />).container.firstElementChild!), `card-${size}`)).toBe(true);
      cleanup();
    }
    expect(hasCls(faceOf(render(<CardFrame title="Default" />).container.firstElementChild!), "card-md")).toBe(true);
  });
  it("gives lg the card title role and sm/md the 16 px semibold title", () => {
    render(<><CardFrame size="lg" title="Big" /><CardFrame size="sm" title="Small" titleAs="h3" /></>);
    expectClasses(screen.getByRole("heading", { name: "Big", level: 2 }), "text-title");
    expectClasses(screen.getByRole("heading", { name: "Small", level: 3 }), "text-body", "font-semibold");
  });
  it("alternates faces with depth: raised, inset, raised", () => {
    const { container } = render(<CardFrame title="One"><CardFrame title="Two"><CardFrame title="Three" /></CardFrame></CardFrame>);
    const faces = [...container.querySelectorAll(".surface")];
    expect(faces.map((f) => ["card-ivory", "card-recess", "card-olive"].find((c) => hasCls(f, c))))
      .toEqual(["card-ivory", "card-recess", "card-ivory"]);
    expect(container.querySelectorAll(".shell")).toHaveLength(1);
  });
  it.each<[Parameters<typeof resolveCardFace>[0], ReturnType<typeof resolveCardFace>]>([
    [{ tone: "ivory", parent: "raised", depth: 1 }, "inset"], [{ level: "inset", parent: "inset", depth: 2 }, "raised"],
    [{ parent: null, depth: 0 }, "raised"], [{ parent: "olive", depth: 1 }, "raised"],
    [{ tone: "olive", parent: "raised", depth: 1 }, "olive"], [{ tone: "ink", parent: null, depth: 0 }, "ink"],
    [{ parent: "ink", depth: 1 }, "ink-inset"], [{ parent: "ink-inset", depth: 2 }, "ink"],
    [{ tone: "ivory", parent: "ink", depth: 1 }, "ink-inset"], [{ tone: "recess", parent: "ink", depth: 1 }, "ink-inset"],
    [{ tone: "ink", parent: "ink", depth: 1 }, "ink-inset"], [{ tone: "ink", parent: "raised", depth: 1 }, "ink"],
    [{ tone: "olive", parent: "ink", depth: 1 }, "olive"],
  ])("resolveCardFace(%j) -> %s", (input, expected) => { expect(resolveCardFace(input)).toBe(expected); });
  it("paints the ink tone as the matte hero card: cream text through the .matte scope", () => {
    const { container } = render(<CardFrame tone="ink" title="Calories left" meta="Today"><CardFrame title="Protein" /></CardFrame>);
    const faces = [...container.querySelectorAll(".surface")];
    expect([hasCls(faces[0], "card-ink"), hasCls(faces[0], "matte")]).toEqual([true, true]);
    expect([hasCls(faces[1], "card-ink-inset"), hasCls(faces[1], "matte")]).toEqual([true, true]);
    expectClasses(screen.getByRole("heading", { name: "Calories left" }), "text-charcoal");
    expectClasses(screen.getByText("Today"), "text-muted");
  });
  it("paints the olive tone with on-primary text", () => {
    render(<CardFrame tone="olive" title="Have AI build my list" meta="Pick foods and meals, yes or no." />);
    const heading = screen.getByRole("heading", { name: "Have AI build my list" });
    expectClasses(heading, "text-on-primary");
    expect(hasCls(heading.closest(".surface")!, "card-olive")).toBe(true);
  });
  it("throws in development at a fourth level", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<CardFrame><CardFrame><CardFrame><CardFrame title="Four" /></CardFrame></CardFrame></CardFrame>))
      .toThrow(/no fourth level/);
    spy.mockRestore();
  });
  it("makes the whole card one button at least 44 px tall, with Enter and Space", () => {
    const onClick = vi.fn(); render(<CardFrame title="Open trends" onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Open trends" });
    expect(button.getAttribute("tabindex")).toBe("0"); expectClasses(button, "min-h-11");
    for (const key of [null, "Enter", " ", "a"]) if (key) fireEvent.keyDown(button, { key }); else fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(3);
  });
  it("is a plain region, not a button, without onClick", () => {
    render(<CardFrame as="section" title="Your week" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("region", { name: "Your week" })).toBeTruthy();
  });
  it("keeps the meta to one truncating line, renders aside/footer, and scopes className to outer element", () => {
    const { container } = render(
      <CardFrame className="mt-2" title="Foods" meta="20–26 Oct · 12 items · 3 in cart"
        aside={<span>12</span>} footer={<button type="button">Edit</button>} />,
    );
    const meta = screen.getByText("20–26 Oct · 12 items · 3 in cart");
    expect(meta.tagName).toBe("P"); expectClasses(meta, "truncate", "text-muted");
    expect(screen.getByText("12")).toBeTruthy(); expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect([hasCls(container.firstElementChild!, "mt-2"), hasCls(container.querySelector(".surface")!, "mt-2")]).toEqual([true, false]);
  });
});
