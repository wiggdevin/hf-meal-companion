// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderBlock, type CoachBlockContext } from "@/components/coach/blocks";

afterEach(cleanup);

describe("the step for a held log", () => {
  it("is a link to the log search with the typed name, and nothing else", () => {
    render(renderBlock({ kind: "log_search", v: 1, id: "a", query: "mac & cheese" }, {} as CoachBlockContext)!);
    expect(screen.getByRole("link", { name: "Search for “mac & cheese” to log it" }).getAttribute("href"))
      .toBe("/?log=open&q=mac%20%26%20cheese");
  });
});
