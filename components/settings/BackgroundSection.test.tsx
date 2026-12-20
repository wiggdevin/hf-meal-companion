// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { readGround } from "@/lib/design/ground-pref";
import { attr, pressKey } from "@/tests/helpers/coloc/components/_helpers-b";
import BackgroundSection from "./BackgroundSection";

describe("Settings › Background", () => {
  let h: ReturnType<typeof bindAccount>;
  beforeEach(() => { localStorage.clear(); delete document.documentElement.dataset.ground; h = bindAccount("user-a"); });
  afterEach(() => { cleanup(); unbindAccount(); });

  it("White on Black paints and keeps the choice per account, maps mist to black, and moves with the arrow keys", () => {
    render(<BackgroundSection />);
    const radios = screen.getAllByRole("radio");
    expect([radios.map((r) => r.textContent), attr(radios[1], "aria-checked"), radios.map((r) => r.tabIndex)])
      .toEqual([["White", "Black"], "true", [-1, 0]]);
    fireEvent.click(radios[0]);
    expect([document.documentElement.dataset.ground, attr(radios[0], "aria-checked"), readGround(h)])
      .toEqual(["white", "true", "white"]);
    unbindAccount(); expect(readGround(bindAccount("user-b"))).toBe("black");
    localStorage.setItem("smc:u:user-a:ground", "mist"); expect(readGround(bindAccount("user-a"))).toBe("black");
    pressKey(radios[0], "ArrowRight");
    expect([document.documentElement.dataset.ground, document.activeElement, radios.map((r) => r.tabIndex)])
      .toEqual(["black", radios[1], [-1, 0]]);
    pressKey(radios[1], "ArrowLeft");
    expect([document.documentElement.dataset.ground, document.activeElement, radios.map((r) => r.tabIndex)])
      .toEqual(["white", radios[0], [0, -1]]);
  });
});
