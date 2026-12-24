// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import { makeMe, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const feedParamsOf = (spy: ReturnType<typeof mockSocialFetch>) =>
  spy.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/social/feed"))
    .map((u) => Object.fromEntries(new URL(u, "http://localhost").searchParams));

describe("the Following tab", () => {
  it("is not narrowed by a circle or a city chosen on For You, and For You keeps them", async () => {
    const spy = mockSocialFetch({}, { me: makeMe(), posts: [makePost()], circles: [{ id: "c1", slug: "la-lunches", name: "LA lunches", joined: false }] });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "LA lunches" }));
    fireEvent.change(screen.getByLabelText("Search city or tag"), { target: { value: "Los Angeles" } });
    const narrowed = { filter: "for_you", circle: "la-lunches", city: "Los Angeles" };
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual(narrowed));

    const view = within(screen.getByRole("group", { name: "Community view" }));
    fireEvent.click(view.getByRole("button", { name: "Following" }));
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual({ filter: "following" }));
    expect(screen.queryByLabelText("Search city or tag")).toBeNull();

    fireEvent.click(view.getByRole("button", { name: "For You" }));
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual(narrowed));
  });
});

describe('"under $8" in the search', () => {
  it("is sent as a price, also inside a circle", async () => {
    const spy = mockSocialFetch({}, { me: makeMe(), posts: [makePost()], circles: [{ id: "c1", slug: "la-lunches", name: "LA lunches", joined: false }] });
    render(<CommunityWorkspace />);
    fireEvent.click(await screen.findByRole("button", { name: "LA lunches" }));
    const search = (value: string) => fireEvent.change(screen.getByLabelText("Search city or tag"), { target: { value } });
    search("under $8");
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual({ filter: "for_you", circle: "la-lunches", maxCostCents: "800" }));
    fireEvent.click(screen.getByRole("button", { name: "LA lunches" }));
    await waitFor(() => expect(feedParamsOf(spy).at(-1)).toEqual({ filter: "for_you", maxCostCents: "800" }));
  });
});
