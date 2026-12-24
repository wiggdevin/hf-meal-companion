// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import PostMediaCard from "@/components/social/PostMediaCard";
import type { SocialPostView } from "@/lib/social/types";
import { makePost, setupSocialUi } from "./_ui-harness";

setupSocialUi();

it.each<[string, Partial<SocialPostView>]>([
  ["without a video", {}],
  ["with a 12 second video", { mediaUrl: "https://media.test/a.mp4", mimeType: "video/mp4", durationSec: 12 }],
])("a routine %s shows no training time, because the author gave none", (_name, post) => {
  render(<PostMediaCard post={makePost({ kind: "routine", caption: "Leg day", ...post })} active={false} viewerProfileId="prof-1"
    onLike={vi.fn()} onSaveRecipe={vi.fn()} onToggleFollow={vi.fn()} onBlock={vi.fn()}
    onReport={vi.fn()} onWithdraw={vi.fn()} onTagClick={vi.fn()} registerRef={vi.fn()} />);
  expect(screen.getByText("Leg day")).toBeTruthy();
  expect(screen.queryByText(/\d min$/)).toBeNull();
});
