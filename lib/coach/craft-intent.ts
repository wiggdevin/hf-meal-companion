/**
 * Narrow, deterministic English intent parser and reference resolver for shared Craft agent
 * actions (docs/plans/2026-12-13-craft-spine.md). Pure TypeScript with no side effects,
 * no default guessing, and strict reference resolution.
 */

export type CraftRef = {
  kind: "lift" | "run" | "ride" | "card";
  source: "session" | "track" | "card";
  id: string;
  label: string;
};

export type CraftIntent =
  | { action: "show"; kind: CraftRef["kind"] }
  | { action: "share"; kind: "lift" | "run" | "ride"; viewer: string }
  | { action: "program"; count: 2 | 3 | 4; equipment: "dumbbells" | "bodyweight" }
  | { action: "targets" }
  | { action: "help" };

const MAX_INPUT_LENGTH = 200;

const NEGATIVE_WORDS = new Set([
  "don't",
  "doesn't",
  "didn't",
  "won't",
  "wouldn't",
  "can't",
  "cannot",
  "couldn't",
  "shouldn't",
  "not",
  "never",
  "no",
  "without",
  "stop",
  "cancel",
  "revoke",
  "unshare",
  "delete",
  "remove",
  "hide",
  "skip",
  "avoid",
  "decline",
  "reject",
]);

const CHAIN_WORDS = new Set([
  "and",
  "then",
  "also",
  "plus",
  "but",
  "or",
  "after",
  "before",
]);

const COUNT_MAP: Record<string, 2 | 3 | 4> = {
  "2": 2,
  two: 2,
  "3": 3,
  three: 3,
  "4": 4,
  four: 4,
};

const EQUIPMENT_MAP: Record<string, "dumbbells" | "bodyweight"> = {
  dumbbell: "dumbbells",
  dumbbells: "dumbbells",
  bodyweight: "bodyweight",
  "body weight": "bodyweight",
  "body-weight": "bodyweight",
};

const SHARE_KIND_MAP: Record<string, "lift" | "run" | "ride"> = {
  lift: "lift",
  "lifting session": "lift",
  "strength session": "lift",
  run: "run",
  "running session": "run",
  "running track": "run",
  "run track": "run",
  ride: "ride",
  "bike ride": "ride",
  "cycling session": "ride",
  "cycling track": "ride",
  "ride track": "ride",
};

const SHOW_SINGULAR_MAP: Record<string, CraftRef["kind"]> = {
  ...SHARE_KIND_MAP,
  card: "card",
  "shared card": "card",
  "activity card": "card",
  "share card": "card",
};

const SHOW_PLURAL_MAP: Record<string, CraftRef["kind"]> = {
  lifts: "lift",
  "lifting sessions": "lift",
  "strength sessions": "lift",
  runs: "run",
  "running sessions": "run",
  "running tracks": "run",
  "run tracks": "run",
  rides: "ride",
  "bike rides": "ride",
  "cycling sessions": "ride",
  "cycling tracks": "ride",
  "ride tracks": "ride",
  cards: "card",
  "shared cards": "card",
  "activity cards": "card",
  "share cards": "card",
};

const SHOW_ALL_MAP: Record<string, CraftRef["kind"]> = {
  ...SHOW_SINGULAR_MAP,
  ...SHOW_PLURAL_MAP,
};

const HELP_RE =
  /^(?:(?:show|open|view)\s+)?craft\s+(?:help|commands|actions)$|^help\s+(?:with\s+)?craft$|^what\s+can\s+craft\s+do$/;

const TARGETS_RE =
  /^(?:(?:review|show|check|view|open|inspect)\s+(?:(?:my|the)\s+)?(?:current\s+)?(?:(?:nutrition|calorie|macro|daily)\s+)?targets?|(?:(?:show|open|view|check|review)\s+)?(?:(?:my|the)\s+)?(?:nutrition|target)\s+review)$/;

const SHARE_NOUN_SRC =
  "lifting session|strength session|lift|running session|running track|run track|run|bike ride|cycling session|cycling track|ride track|ride";

const SHARE_RE = new RegExp(
  `^(?:(?:preview\\s+sharing|share)\\s+(?:that|this|my|the)\\s+(${SHARE_NOUN_SRC})\\s+(?:with|to)|send\\s+(?:that|this|my|the)\\s+(${SHARE_NOUN_SRC})\\s+to)\\s+@([a-z0-9_]{3,24})$`,
);

const PROGRAM_VERB_SRC = "(?:(?:make|build|create|generate|draft|preview|plan|propose)(?:\\s+me)?\\s+)?";
const COUNT_SRC = "(2|3|4|two|three|four)";
const EQUIP_SRC = "(dumbbells?|body[-\\s]?weight)";
const PLAN_NOUN_SRC = "(?:(?:strength|workout)\\s+)?(?:program|plan)";
const DAYS_MOD_SRC = "(?:-day|\\s+days?)(?:\\s+(?:a|per)\\s+week)?";

const PROGRAM_PATTERNS: readonly {
  re: RegExp;
  countGroup: number;
  equipGroup: number;
}[] = [
  {
    re: new RegExp(`^${PROGRAM_VERB_SRC}(?:a\\s+)?${COUNT_SRC}${DAYS_MOD_SRC}\\s+${EQUIP_SRC}\\s+${PLAN_NOUN_SRC}$`),
    countGroup: 1,
    equipGroup: 2,
  },
  {
    re: new RegExp(`^${PROGRAM_VERB_SRC}(?:a\\s+)?${EQUIP_SRC}\\s+${COUNT_SRC}${DAYS_MOD_SRC}\\s+${PLAN_NOUN_SRC}$`),
    countGroup: 2,
    equipGroup: 1,
  },
  {
    re: new RegExp(
      `^${PROGRAM_VERB_SRC}(?:a\\s+)?${COUNT_SRC}${DAYS_MOD_SRC}\\s+${PLAN_NOUN_SRC}\\s+(?:with|using)\\s+${EQUIP_SRC}$`,
    ),
    countGroup: 1,
    equipGroup: 2,
  },
  {
    re: new RegExp(
      `^${PROGRAM_VERB_SRC}(?:a\\s+)?${EQUIP_SRC}\\s+${PLAN_NOUN_SRC}\\s+(?:for|of)\\s+${COUNT_SRC}\\s+days?(?:\\s+(?:a|per)\\s+week)?$`,
    ),
    countGroup: 2,
    equipGroup: 1,
  },
];

const SHOW_SINGULAR_SRC = `shared card|activity card|share card|card|${SHARE_NOUN_SRC}`;
const SHOW_PLURAL_SRC =
  "shared cards|activity cards|share cards|cards|lifting sessions|strength sessions|lifts|running sessions|running tracks|run tracks|runs|bike rides|cycling sessions|cycling tracks|ride tracks|rides";
const SHOW_ANY_SRC = `${SHOW_PLURAL_SRC}|${SHOW_SINGULAR_SRC}`;

const SHOW_VERB_RE = new RegExp(
  `^(?:show|open|view|review|inspect|list|check|see)\\s+(?:(that|this)\\s+(${SHOW_SINGULAR_SRC})|(all(?:\\s+my)?)\\s+(${SHOW_PLURAL_SRC})|(?:(?:my|the)\\s+)?(${SHOW_ANY_SRC}))$`,
);

const SHOW_BARE_RE = new RegExp(
  `^(?:(?:that|this)\\s+(${SHOW_SINGULAR_SRC})|my\\s+(${SHOW_ANY_SRC}))$`,
);

function normalize(text: string): string | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_INPUT_LENGTH) return null;
  if (/[\r\n]/.test(trimmed)) return null;

  const cleaned = trimmed
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2010-\u2013]/g, "-")
    .replace(/[ \t]+/g, " ")
    .toLowerCase();

  if (/[;,|&/]/.test(cleaned)) return null;

  const stripped = cleaned.replace(/[.?!]$/, "").trim();
  if (!stripped || /[.?!]/.test(stripped)) return null;

  const polite = stripped
    .replace(/^please\s+/, "")
    .replace(/\s+please$/, "")
    .trim();
  if (!polite) return null;

  for (const token of polite.split(" ")) {
    if (token.startsWith("@")) continue;
    if (NEGATIVE_WORDS.has(token) || CHAIN_WORDS.has(token)) return null;
  }

  return polite;
}

function parseProgram(input: string): CraftIntent | null {
  for (const { re, countGroup, equipGroup } of PROGRAM_PATTERNS) {
    const match = re.exec(input);
    if (!match) continue;
    const count = COUNT_MAP[match[countGroup] ?? ""];
    const equipment = EQUIPMENT_MAP[match[equipGroup] ?? ""];
    if (count && equipment) {
      return { action: "program", count, equipment };
    }
  }
  return null;
}

function parseShare(input: string): CraftIntent | null {
  const match = SHARE_RE.exec(input);
  if (!match) return null;
  const rawKind = match[1] ?? match[2] ?? "";
  const kind = SHARE_KIND_MAP[rawKind];
  const viewer = match[3];
  if (!kind || !viewer) return null;
  return { action: "share", kind, viewer };
}

function parseShow(input: string): CraftIntent | null {
  const verbMatch = SHOW_VERB_RE.exec(input);
  if (verbMatch) {
    const noun = verbMatch[2] ?? verbMatch[4] ?? verbMatch[5] ?? "";
    const kind = SHOW_ALL_MAP[noun];
    return kind ? { action: "show", kind } : null;
  }

  const bareMatch = SHOW_BARE_RE.exec(input);
  if (bareMatch) {
    const noun = bareMatch[1] ?? bareMatch[2] ?? "";
    const kind = SHOW_ALL_MAP[noun];
    return kind ? { action: "show", kind } : null;
  }

  return null;
}

export function parseCraftIntent(text: string): CraftIntent | null {
  const normalized = normalize(text);
  if (!normalized) return null;

  if (HELP_RE.test(normalized)) return { action: "help" };
  if (TARGETS_RE.test(normalized)) return { action: "targets" };

  return (
    parseShare(normalized) ??
    parseProgram(normalized) ??
    parseShow(normalized)
  );
}

export function resolveCraftRef(
  choices: readonly CraftRef[],
  kind: CraftRef["kind"],
  last?: CraftRef,
): CraftRef[] {
  if (last && last.kind === kind) {
    const match = choices.find(
      (choice) =>
        choice.kind === kind &&
        choice.source === last.source &&
        choice.id === last.id,
    );
    return match ? [match] : [];
  }
  return choices.filter((choice) => choice.kind === kind);
}
