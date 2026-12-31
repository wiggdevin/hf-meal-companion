// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import CommunityWorkspace from "@/components/social/CommunityWorkspace";
import type { SocialPostView } from "@/lib/social/types";
import { makeAuthor, makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const ME = makeAuthor({ publicProfileId: "prof-1", handle: "me_jadas", displayName: "Sam" });
const MINE = makePost({
  id: "mine", author: ME, kind: "photo", mediaUrl: "https://signed.local/rice.jpg", caption: "Rice for fuor", tags: ["dinner", "prep"], mealCostCents: 120,
  ruleCheck: { level: "breaks", text: "Breaks your food rules: Rice." },
  recipePayload: { title: "Rice for fuor", kcal: 420, proteinG: null, ingredients: [{ name: "Rice", grams: 400 }, { name: "Salt" }], servings: 4,
    steps: ["Rinse the rice", "Simmer"], credit: { name: "recipes.example", url: "https://recipes.example/rice" } },
});
const EDITED: SocialPostView = { ...MINE, caption: "Rice for four", edited: true, ruleCheck: undefined };
const sheet = () => screen.queryByRole("dialog", { name: "Edit post" });
const field = (label: string) => within(sheet()!).getByLabelText<HTMLInputElement>(label);
const caption = (value: string) => fireEvent.change(field("Caption"), { target: { value } });
const save = () => fireEvent.click(within(sheet()!).getByRole("button", { name: "Save changes" }));
const leave = async () => {
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(document.getElementById("post-caption")).toBeNull());
};

/** Opens the editor on one's own post. The answer holds what the phone sends. */
async function openEditor(post: SocialPostView, answer: () => Response | Promise<Response>) {
  const sent: Record<string, unknown>[] = [];
  mockSocialFetch({
    feedGet: () => Response.json({ items: [post, makePost({ id: "theirs", caption: "Peer tip" })], nextCursor: null }),
    postPatch: (url, body) => { sent.push({ url, ...body }); return answer(); },
  });
  render(<CommunityWorkspace />);
  // Only on one's own post, so there is one button.
  fireEvent.click(await screen.findByRole("button", { name: "Edit post" }));
  await screen.findByRole("dialog", { name: "Edit post" });
  return sent;
}

describe("editing a post from its card", () => {
  it("starts from the published text, and shows the new text and that it was edited", async () => {
    const sent = await openEditor(MINE, () => Response.json({ post: EDITED }));
    expect([field("Caption").value, field("Tags (comma separated)").value, field("Cost per person ($)").value, field("Servings").value,
      field("Calories (kcal)").value, field("Steps, one per line (optional)").value, field("Link").value])
      .toEqual(["Rice for fuor", "dinner, prep", "1.20", "4", "420", "Rinse the rice\nSimmer", "https://recipes.example/rice"]);
    // The picture and the type of a post stay, so there is nothing to choose.
    expect(within(sheet()!).queryByRole("group", { name: "Post type" })).toBeNull();
    expect(within(sheet()!).queryByLabelText("Choose image or video")).toBeNull();

    caption("Rice for four");
    save();
    await screen.findByText("Edited");
    await waitFor(() => expect(sheet()).toBeNull());
    expect(sent).toEqual([{
      // Only what changed. The title came from the caption, so it follows it. The salt never had grams, and still has none.
      recipePayload: { ...MINE.recipePayload, title: "Rice for four", carbsG: null, fatG: null, ingredients: [{ name: "Rice", grams: 400 }, { name: "Salt", grams: null }] },
      url: "/api/social/posts/mine", caption: "Rice for four",
    }]);
    // The food rule mark belonged to the old text.
    expect(screen.queryByText("Breaks your food rules: Rice.")).toBeNull();
    expect(document.querySelectorAll("[data-post-id]")).toHaveLength(2);
  });

  it("keeps a title that the author wrote", async () => {
    const sent = await openEditor({ ...MINE, recipePayload: { ...MINE.recipePayload!, title: "Grandma's rice" } }, () => Response.json({ post: EDITED }));
    expect(field("Recipe title").value).toBe("Grandma's rice");
    caption("Rice for four");
    save();
    await waitFor(() => expect(sent).toEqual([{ url: "/api/social/posts/mine", caption: "Rice for four" }]));
  });

  it("sends nothing when nothing changed", async () => {
    const sent = await openEditor(MINE, () => Response.json({ post: EDITED }));
    save();
    await waitFor(() => expect(sheet()).toBeNull());
    expect(sent).toEqual([]);
  });

  it("keeps what the form cannot show, and takes a new name for an ingredient without grams", async () => {
    const recipe = { ...MINE.recipePayload!, title: "Grandma's rice", ingredients: [{ name: "Rcie" }, { name: "Flour", grams: 33.35 }], steps: ["Step 2", "1. Rinse"] };
    const sent = await openEditor({ ...MINE, recipePayload: recipe }, () => Response.json({ post: EDITED }));
    fireEvent.change(field("Tags (comma separated)"), { target: { value: "dinner" } });
    fireEvent.change(field("Ingredient 1"), { target: { value: "Rice" } });
    save();
    await waitFor(() => expect(sent).toMatchObject([{ tags: ["dinner"], recipePayload: { ingredients: [{ name: "Rice", grams: null }, { name: "Flour", grams: 33.35 }] } }]));
  });

  it("keeps the likes of the post", async () => {
    await openEditor({ ...MINE, likeCount: 7, viewerLiked: true }, () => Response.json({ post: { ...EDITED, likeCount: 0, viewerLiked: false } }));
    caption("Rice for four");
    save();
    await screen.findByText("Edited");
    expect(within(document.getElementById("post-mine")!).getByRole("button", { name: /like/i }).textContent).toContain("7");
  });

  it("says why a text was refused, and leaves the post as it was", async () => {
    await openEditor(MINE, () => Response.json({ error: "jadas_quality_gate", message: "That text does not fit here." }, { status: 422 }));
    caption("Buy my coins");
    save();
    expect((await within(sheet()!).findByRole("alert")).textContent).toContain("That text does not fit here.");
    expect(field("Caption").value).toBe("Buy my coins");
    await leave();
    expect(screen.queryByText("Edited")).toBeNull();
    expect(document.getElementById("post-mine")!.textContent).toContain("Rice for fuor");
  });

  it("says it on the page when the sheet was closed before the answer", async () => {
    let answer = (_: Response) => {};
    await openEditor(MINE, () => new Promise<Response>((resolve) => { answer = resolve; }));
    caption("Rice for four");
    save();
    await leave();
    await act(async () => { answer(Response.json({ error: "social_unavailable", message: "Community is not available right now." }, { status: 503 })); });
    expect((await screen.findByRole("alert")).textContent).toContain("Changed post: Community is not available right now.");
  });

  it("does not keep the text of an edit as an unfinished post", async () => {
    await openEditor(MINE, () => Response.json({ post: EDITED }));
    caption("Rice for four");
    await leave();
    fireEvent.click(screen.getByRole("button", { name: "Create a post" }));
    const composer = await screen.findByRole("dialog", { name: "New JADOS post" });
    expect(within(composer).getByLabelText<HTMLTextAreaElement>("Caption").value).toBe("");
  });
});
