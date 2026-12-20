import { expect, it } from "vitest";
import { freshnessLine, readFreshness } from "@/lib/dev/freshness";

it("reads branch/behind, handles git failure, and formats stale lines only", () => {
  expect(readFreshness((args) => args.startsWith("rev-parse") ? "feat/x\n" : "21\n")).toEqual({ branch: "feat/x", behind: 21 });
  expect(readFreshness(() => { throw new Error("no git"); })).toBeNull();
  expect([freshnessLine({ branch: "main", behind: 0 }), freshnessLine(null)]).toEqual([null, null]);
  expect(freshnessLine({ branch: "feat/solid-onyx-ground", behind: 21 }))
    .toBe("Old code: feat/solid-onyx-ground is 21 commits behind main. Pull, or open the current checkout.");
});
