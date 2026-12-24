// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PostComposerSheet from "@/components/social/PostComposerSheet";
import { makePost, mockSocialFetch, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const publish = () => fireEvent.click(screen.getByRole("button", { name: "Publish post" }));

/** A tip with the optional recipe panel open. `sent` holds the request bodies. */
async function openTip() {
  const sent: Record<string, unknown>[] = [];
  mockSocialFetch({ postsPost: (body) => { sent.push(body); return Response.json({ post: makePost() }); } });
  const onPublished = vi.fn();
  render(<PostComposerSheet onClose={vi.fn()} onPublished={onPublished} />);
  fireEvent.click(screen.getByRole("button", { name: "Tip" }));
  type("Caption", "Satay bowl");
  fireEvent.click(screen.getByRole("button", { name: /Add recipe & macros/ }));
  await screen.findByLabelText("Ingredient 1");
  return { sent, onPublished };
}

describe("recipe details on a post that is not a recipe", () => {
  it("does not publish while an ingredient has no grams, and says what is missing", async () => {
    const { sent, onPublished } = await openTip();
    type("Ingredient 1", "Rice, white");
    type("Grams", "180");
    fireEvent.click(screen.getByRole("button", { name: "+ Add ingredient" }));
    type("Ingredient 2", "Peanuts");
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("every ingredient needs a name and grams");
    expect(sent).toHaveLength(0);

    type("Ingredient 2", "");
    fireEvent.change(screen.getAllByLabelText("Grams")[1], { target: { value: "30" } });
    publish();
    await screen.findByRole("alert");
    expect(sent).toHaveLength(0);

    type("Ingredient 2", "Peanuts");
    publish();
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(sent).toMatchObject([{
      kind: "tip", recipePayload: { ingredients: [{ name: "Rice, white", grams: 180 }, { name: "Peanuts", grams: 30 }] },
    }]);
  });

  it("publishes macros typed without ingredients, and keeps a typed 0 apart from a blank field", async () => {
    const { sent, onPublished } = await openTip();
    type("Calories (kcal)", "120");
    type("Fat (g)", "0");
    publish();
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(sent[0].recipePayload).toEqual({ title: "Satay bowl", kcal: 120, proteinG: null, carbsG: null, fatG: 0 });
  });

  it("names the macros when one is out of range, and does not publish", async () => {
    const { sent } = await openTip();
    type("Protein (g)", "-5");
    publish();
    expect((await screen.findByRole("alert")).textContent).toContain("protein, carbs and fat from 0 to 1000 g");
    expect(sent).toHaveLength(0);
  });

  it("sends no recipe when the panel is opened and left empty", async () => {
    const { sent, onPublished } = await openTip();
    publish();
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(sent[0].recipePayload).toBeNull();
  });
});
