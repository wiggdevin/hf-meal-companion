// The closed list of parts that a generated screen is built from, and what each part may be given.
// Server and tests only: the phone imports the types, never this module (tests/genui/catalog.test.ts).
import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";
import { MESSAGE_MAX } from "@/lib/coach/source";
import { UI_PARTS } from "@/lib/coach/ui-blocks";

const plain = { type: true } as const;

export const GENUI_COMPONENTS = {
  Screen: { props: z.object({}).strict(), slots: ["default"], description: "A whole screen: its parts, one under the other." },
  Greeting: { props: z.object({ ask: z.string().min(1).max(60), about: z.string().min(1).max(120) }).strict(), slots: [],
    description: "The opening question of a screen that has no figures to show." },
  Card: { props: z.object({ title: z.string().min(1).max(80).optional() }).strict(), slots: ["default"],
    description: "One answer. It holds the other parts and never another Card." },
  Text: { props: UI_PARTS.text.omit(plain), slots: [], description: "One line of text." },
  Source: { props: z.object({ text: z.string().min(1).max(MESSAGE_MAX) }).strict(), slots: [], description: "The exact words that go with a question. Long ones are folded." },
  Metrics: { props: UI_PARTS.metrics.omit(plain), slots: [], description: "Up to four figures with their names." },
  Rows: { props: UI_PARTS.list.omit(plain), slots: [], description: "A short list." },
  Meal: { props: UI_PARTS.meal.omit(plain), slots: [], description: "One planned meal, as a plate or as a list to prepare." },
  Progress: { props: UI_PARTS.progress.omit(plain), slots: [], description: "Calories and macros so far against the target." },
  Note: { props: UI_PARTS.note.omit(plain), slots: [], description: "One short remark." },
  Question: { props: UI_PARTS.question.omit(plain).extend({ answer: z.object({ $bindState: z.string() }).strict() }), slots: [], events: ["press"],
    description: "A question with two to eight choices: one goes at once, many are ticked and sent together. `answer` is where the choice is kept." },
  Link: { props: UI_PARTS.link.omit(plain), slots: [], description: "The way to one page of the app." },
  Bars: { props: z.object({ days: z.array(z.object({ date: z.iso.date(), label: z.string().min(1).max(3), value: z.number().nonnegative().nullable() }).strict()).min(1).max(7) }).strict(),
    slots: [], description: "Protein per day for up to seven days. A day without a full log is null, never zero." },
  Tiles: { props: z.object({}).strict(), slots: ["default"], description: "Two columns of Tile." },
  Tile: { props: z.object({ eyebrow: z.string().min(1).max(12), label: z.string().min(1).max(40), kind: z.enum(["ask", "tool"]) }).strict(),
    slots: [], events: ["press"], description: "Something to start from. An `ask` needs Dash to answer; a `tool` opens on the phone." },
  Actions: { props: z.object({}).strict(), slots: ["default"], description: "A row of Buttons." },
  Button: { props: z.object({ label: z.string().min(1).max(40), variant: z.enum(["primary", "outline", "quiet"]) }).strict(),
    slots: [], events: ["press"], description: "Does one thing when pressed." },
};
export const GENUI_ACTIONS = {
  say: { params: z.object({ text: z.string().min(1).max(MESSAGE_MAX) }).strict(), description: "Sends the text as the person's next message." },
  program: { params: z.object({}).strict(), description: "Opens the training program builder." },
};

export const genUiCatalog = defineCatalog(schema, { components: GENUI_COMPONENTS, actions: GENUI_ACTIONS });

export type GenUiComponentName = keyof typeof GENUI_COMPONENTS;
export type GenUiProps<K extends GenUiComponentName> = z.infer<(typeof GENUI_COMPONENTS)[K]["props"]>;
export type GenUiActionName = keyof typeof GENUI_ACTIONS;
export type GenUiActionParams<K extends GenUiActionName> = z.infer<(typeof GENUI_ACTIONS)[K]["params"]>;
