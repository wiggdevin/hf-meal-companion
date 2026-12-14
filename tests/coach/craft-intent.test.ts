import { describe, expect, it } from "vitest";
import {
  parseCraftIntent,
  resolveCraftRef,
  type CraftIntent,
  type CraftRef,
} from "@/lib/coach/craft-intent";

describe("parseCraftIntent", () => {
  describe("demo phrases", () => {
    it.each<[string, CraftIntent]>([
      ["that lift", { action: "show", kind: "lift" }],
      ["show that run", { action: "show", kind: "run" }],
      ["show my lifts", { action: "show", kind: "lift" }],
      ["show that shared card", { action: "show", kind: "card" }],
      [
        "share that lift with @craft_viewer",
        { action: "share", kind: "lift", viewer: "craft_viewer" },
      ],
      [
        "make a two day dumbbell program",
        { action: "program", count: 2, equipment: "dumbbells" },
      ],
      ["review my targets", { action: "targets" }],
      ["craft help", { action: "help" }],
    ])("parses %j", (input, expected) => {
      expect(parseCraftIntent(input)).toEqual(expected);
    });
  });

  describe("reasonable variants", () => {
    it.each<[string, CraftIntent]>([
      // show
      ["  THAT   LIFT! ", { action: "show", kind: "lift" }],
      ["please show that run?", { action: "show", kind: "run" }],
      ["show that ride please.", { action: "show", kind: "ride" }],
      ["that ride", { action: "show", kind: "ride" }],
      ["this shared card", { action: "show", kind: "card" }],
      ["open that activity card", { action: "show", kind: "card" }],
      ["view my shared cards", { action: "show", kind: "card" }],
      ["list all my runs", { action: "show", kind: "run" }],
      ["my rides", { action: "show", kind: "ride" }],
      ["show my bike rides", { action: "show", kind: "ride" }],
      ["review that lift", { action: "show", kind: "lift" }],
      ["inspect the running track", { action: "show", kind: "run" }],

      // share
      [
        "SHARE THAT LIFT WITH @Craft_Viewer.",
        { action: "share", kind: "lift", viewer: "craft_viewer" },
      ],
      [
        "share my run with @Viewer_01",
        { action: "share", kind: "run", viewer: "viewer_01" },
      ],
      [
        "send that bike ride to @CRAFT_VIEWER",
        { action: "share", kind: "ride", viewer: "craft_viewer" },
      ],
      [
        "preview sharing this lift with @craft_viewer",
        { action: "share", kind: "lift", viewer: "craft_viewer" },
      ],
      [
        "share that lift with @skip",
        { action: "share", kind: "lift", viewer: "skip" },
      ],

      // program
      [
        "make a 2-day dumbbell program",
        { action: "program", count: 2, equipment: "dumbbells" },
      ],
      [
        "build a 3 day bodyweight strength program",
        { action: "program", count: 3, equipment: "bodyweight" },
      ],
      [
        "create a four-day body weight plan",
        { action: "program", count: 4, equipment: "bodyweight" },
      ],
      [
        "draft a three\u2013day body-weight workout plan",
        { action: "program", count: 3, equipment: "bodyweight" },
      ],
      [
        "make me a 4 day strength program with dumbbells",
        { action: "program", count: 4, equipment: "dumbbells" },
      ],
      [
        "generate a dumbbell program for 2 days",
        { action: "program", count: 2, equipment: "dumbbells" },
      ],
      [
        "preview a bodyweight plan for three days a week",
        { action: "program", count: 3, equipment: "bodyweight" },
      ],
      [
        "plan a 2 day dumbbells program",
        { action: "program", count: 2, equipment: "dumbbells" },
      ],

      // targets
      ["Review my targets.", { action: "targets" }],
      ["review targets", { action: "targets" }],
      ["show my nutrition targets", { action: "targets" }],
      ["check my calorie targets", { action: "targets" }],
      ["view my macro targets", { action: "targets" }],
      ["open nutrition review", { action: "targets" }],
      ["nutrition review", { action: "targets" }],
      ["review my current targets", { action: "targets" }],

      // help
      ["Craft help?", { action: "help" }],
      ["show craft help", { action: "help" }],
      ["craft commands", { action: "help" }],
      ["craft actions", { action: "help" }],
      ["help craft", { action: "help" }],
      ["what can craft do?", { action: "help" }],
    ])("parses variant %j", (input, expected) => {
      expect(parseCraftIntent(input)).toEqual(expected);
    });
  });

  describe("no guessing recipients or defaults", () => {
    it.each([
      // missing or invalid share recipient / kind
      "share that lift",
      "share that lift with",
      "share that lift with someone",
      "share that lift with everyone",
      "share that lift with craft_viewer",
      "share that lift with @",
      "share that lift with @ab",
      "share that lift with @this_handle_is_longer_than_24",
      "share that lift with @bad-handle",
      "share that lift with @bad.handle",
      "share that with @craft_viewer",
      "share that workout with @craft_viewer",
      "share that card with @craft_viewer",
      "share that shared card with @craft_viewer",

      // missing or out-of-range program count / equipment
      "make a dumbbell program",
      "make a bodyweight program",
      "make a two day program",
      "make a 3 day strength program",
      "make a strength program",
      "make a 1 day dumbbell program",
      "make a 5 day dumbbell program",
      "make a five day bodyweight program",
      "make a 2 day barbell program",
      "make a 3 day kettlebell program",

      // ambiguous or underspecified show
      "show that",
      "show my workouts",
      "show that session",
      "lift",
      "run",
      "ride",
      "card",
      "targets",
      "help",
    ])("rejects underspecified or invalid %j", (input) => {
      expect(parseCraftIntent(input)).toBeNull();
    });
  });

  describe("negatives, chained commands, and unrelated text", () => {
    it.each([
      // negatives
      "don't show that lift",
      "don\u2019t show that lift",
      "do not show that run",
      "not that lift",
      "never show my lifts",
      "no lifts",
      "don't share that lift with @craft_viewer",
      "stop sharing that lift with @craft_viewer",
      "unshare that lift with @craft_viewer",
      "revoke that shared card",
      "cancel that shared card",
      "delete that lift",
      "remove that run",
      "hide that shared card",
      "don't make a two day dumbbell program",
      "make a two day program without dumbbells",
      "don't review my targets",
      "no craft help",
      "cannot review my targets",

      // chained / compound commands
      "show that lift and review my targets",
      "show my lifts, then review my targets",
      "show that run; review my targets",
      "show that run. review my targets.",
      "show that run\nreview my targets",
      "share that lift with @craft_viewer and @craft_outside",
      "share that lift and that run with @craft_viewer",
      "make a two or three day dumbbell program",
      "make a two day dumbbell and bodyweight program",
      "make a 2/3 day dumbbell program",
      "show my lifts or my runs",
      "review my targets also show craft help",
      "that lift then that run",

      // unrelated text and conversational questions
      "",
      "   ",
      "hello",
      "what should I eat for lunch?",
      "log 100g banana",
      "that lift was heavy",
      "I finished a two day dumbbell program",
      "how do I share that lift with @craft_viewer?",
      "why did you show my lifts?",
      "set my targets to 2200 calories",
      "update my targets",
      "show yesterday's lift",
      "show my fastest run",
      "help me pick dinner",
      `${"a".repeat(201)}`,
    ])("rejects %j", (input) => {
      expect(parseCraftIntent(input)).toBeNull();
    });
  });
});

describe("resolveCraftRef", () => {
  const liftA: CraftRef = {
    kind: "lift",
    source: "session",
    id: "lift-1",
    label: "Upper body",
  };
  const liftB: CraftRef = {
    kind: "lift",
    source: "session",
    id: "lift-2",
    label: "Upper body",
  };
  const runA: CraftRef = {
    kind: "run",
    source: "track",
    id: "run-1",
    label: "Morning run",
  };
  const cardA: CraftRef = {
    kind: "card",
    source: "card",
    id: "card-1",
    label: "Shared Upper body",
  };

  it("returns all matching choices for kind when last is omitted, keeping duplicate titles ambiguous", () => {
    const choices: CraftRef[] = [liftA, runA, liftB, cardA];
    const resolved = resolveCraftRef(choices, "lift");

    expect(resolved).toEqual([liftA, liftB]);
    expect(resolved).not.toBe(choices);
  });

  it("returns all matching choices when last has a different kind", () => {
    const choices: CraftRef[] = [liftA, runA, liftB];

    expect(resolveCraftRef(choices, "lift", runA)).toEqual([liftA, liftB]);
    expect(resolveCraftRef(choices, "run", liftA)).toEqual([runA]);
  });

  it("returns only the fresh choice matching source and id when last.kind matches", () => {
    const freshLiftA: CraftRef = {
      kind: "lift",
      source: "session",
      id: "lift-1",
      label: "Upper body (renamed)",
    };
    const choices: CraftRef[] = [freshLiftA, liftB, runA];
    const resolved = resolveCraftRef(choices, "lift", liftA);

    expect(resolved).toEqual([freshLiftA]);
    expect(resolved[0]).toBe(freshLiftA);
    expect(resolved[0]).not.toBe(liftA);
  });

  it("returns [] and never falls back to a different record when last is missing (e.g. account switch or revoke)", () => {
    const otherAccountSameTitle: CraftRef = {
      kind: "lift",
      source: "session",
      id: "lift-other-account",
      label: "Upper body",
    };

    expect(resolveCraftRef([otherAccountSameTitle, liftB], "lift", liftA)).toEqual([]);
    expect(resolveCraftRef([], "card", cardA)).toEqual([]);
  });

  it("requires both source and id to match when last.kind matches", () => {
    const differentSourceSameId: CraftRef = {
      kind: "lift",
      source: "card",
      id: "lift-1",
      label: "Upper body",
    };

    expect(resolveCraftRef([differentSourceSameId], "lift", liftA)).toEqual([]);
  });

  it("returns [] when no choices match the requested kind", () => {
    expect(resolveCraftRef([liftA, runA], "ride")).toEqual([]);
  });

  it("does not mutate input arrays or references", () => {
    const choices: CraftRef[] = [liftA, runA];
    const snapshot = choices.map((item) => ({ ...item }));
    const lastSnapshot = { ...liftA };

    resolveCraftRef(choices, "lift", liftA);

    expect(choices).toEqual(snapshot);
    expect(liftA).toEqual(lastSnapshot);
  });
});
