// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderBlock } from "@/components/coach/blocks";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";

const thumbnail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/media/thumbnail-client", async (original) => ({ ...(await original<object>()), entryThumbnailUrl: thumbnail }));
const UUID = (n: number) => `3f1b1a2c-0000-4000-8000-${String(n).padStart(12, "0")}`, FRI = "2026-09-18";
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the card", () => {
  const photo = (n: number, title: string) => ({ entryId: UUID(n), date: FRI, at: "12:01", title }), block = { kind: "photos", v: 1, id: "card-1", photos: [photo(1, "Chicken breast"), photo(2, "White rice")] };
  beforeEach(() => { thumbnail.mockReset(); });
  it("asks for each picture, and shows what it is and when it was", async () => {
    thumbnail.mockImplementation(async (id: string) => (id === UUID(1) ? "https://storage.test/one.jpg" : null));
    await act(async () => { render(renderBlock(block, blockContext())!); });
    expect(screen.getByRole("img", { name: "Photo of Chicken breast" }).getAttribute("src")).toBe("https://storage.test/one.jpg"); expect(screen.getAllByText("Fri, Sep 18, 12:01")).toHaveLength(2);
    expect(screen.getByText("White rice")).toBeTruthy(); expect(screen.getAllByText("Can’t show this photo now")).toHaveLength(1); expect(thumbnail.mock.calls).toEqual([[UUID(1)], [UUID(2)]]);
  });
  it("says so when a picture does not load, and nothing while it is asked for", async () => {
    let answer!: (url: string) => void; thumbnail.mockImplementationOnce(() => new Promise((ok) => { answer = ok; })).mockRejectedValueOnce(new Error("offline"));
    await act(async () => { render(renderBlock(block, blockContext())!); }); expect(screen.getAllByText("Can’t show this photo now")).toHaveLength(1);
    await act(async () => { answer("https://storage.test/one.jpg"); }); await act(async () => { screen.getByRole("img").dispatchEvent(new Event("error")); }); expect(screen.getAllByText("Can’t show this photo now")).toHaveLength(2);
  });
  it("refuses a block with anything else in it", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (const bad of [{ ...block, photos: [] }, { ...block, photos: [{ ...photo(1, "x"), url: "https://evil.test/x.jpg" }] }, { ...block, photos: [{ ...photo(1, "x"), entryId: "1" }] }]) { expect(uiBlockSchema.safeParse(bad).success).toBe(false); expect(renderBlock(bad, blockContext())).toBeNull(); }
  });
});
