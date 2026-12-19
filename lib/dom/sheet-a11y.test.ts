import { beforeEach, describe, expect, it } from "vitest";
import { __resetScrollLockForTests, lockBodyScroll } from "./scroll-lock";
import { excludeElement, isSheetCloseKey, nextTrapFocus } from "./sheet-a11y";

describe("scroll-lock & sheet-a11y", () => {
  beforeEach(() => __resetScrollLockForTests());
  it("sets overflow hidden while locked", () => {
    const b = { style: { overflow: "" } };
    lockBodyScroll(b);
    expect(b.style.overflow).toBe("hidden");
  });
  it.each([["auto"], [""]])("restores prior overflow (%j)", (init) => {
    const b = { style: { overflow: init } };
    const unlock = lockBodyScroll(b);
    expect(b.style.overflow).toBe("hidden");
    unlock();
    expect(b.style.overflow).toBe(init);
  });
  it("stays locked across stacked sheet hand-offs", () => {
    const b = { style: { overflow: "" } };
    const [u1, u2] = [lockBodyScroll(b), lockBodyScroll(b)];
    u1();
    expect(b.style.overflow).toBe("hidden");
    u2();
    expect(b.style.overflow).toBe("");
  });
  it.each([
    ["restores overflow before first lock", (b: { style: { overflow: string } }) => {
      const [u1, u2] = [lockBodyScroll(b), lockBodyScroll(b)]; u1(); u2();
    }],
    ["is idempotent on repeated unlock", (b: { style: { overflow: string } }) => {
      const u = lockBodyScroll(b); u(); u();
    }],
  ])("%s", (_n, run) => {
    const b = { style: { overflow: "auto" } };
    run(b);
    expect(b.style.overflow).toBe("auto");
  });
  const focus = () => {};
  const [first, middle, last] = [{ focus, id: "first" }, { focus, id: "middle" }, { focus, id: "last" }];
  const [scrim, closeIcon, searchInput] = [{ id: "scrim" }, { id: "closeIcon" }, { id: "searchInput" }];
  const disabled = { focus, id: "disabled" };
  const all = [first, middle, last];
  it("closes on Escape", () => expect(isSheetCloseKey("Escape")).toBe(true));
  it("leaves other keys alone", () => ["Enter", "Tab", "a"].forEach((k) => expect(isSheetCloseKey(k)).toBe(false)));
  it.each([
    ["wraps Tab last->first", all, last, false, first],
    ["wraps Shift+Tab first->last", all, first, true, last],
    ["ignores Tab in middle", all, middle, false, null],
    ["recovers when focused item leaves", all, disabled, false, first],
    ["no-op when list empty", [], null, false, null],
  ])("nextTrapFocus: %s", (_n, list, active, shift, want) => {
    expect(nextTrapFocus(list, active, shift)).toBe(want);
    if (active === middle) expect(nextTrapFocus(list, active, true)).toBeNull();
    if (active === disabled) expect(nextTrapFocus(list, active, true)).toBe(last);
  });
  it.each([
    ["drops excluded by ref", [scrim, closeIcon, searchInput], scrim, [closeIcon, searchInput]],
    ["unchanged for null", [closeIcon, searchInput], null, [closeIcon, searchInput]],
    ["unchanged when absent", [closeIcon, searchInput], scrim, [closeIcon, searchInput]],
  ])("excludeElement: %s", (_n, list, drop, want) => expect(excludeElement(list, drop)).toEqual(want));
});
