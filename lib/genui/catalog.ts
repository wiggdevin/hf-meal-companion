// The closed list of parts that a generated screen is built from, and what each part may be given.
// Server and tests only: the phone imports the types, never this module (tests/genui/catalog.test.ts).
import { defineCatalog } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { z } from "zod";
import { UI_PARTS } from "@/lib/coach/ui-blocks";

const plain = { type: true } as const;

export const GENUI_COMPONENTS = {
  Card: { props: z.object({ title: z.string().min(1).max(80).optional() }).strict(), slots: ["default"],
    description: "One answer. It holds the other parts and never another Card." },
  Text: { props: UI_PARTS.text.omit(plain), slots: [], description: "One line of text." },
  Metrics: { props: UI_PARTS.metrics.omit(plain), slots: [], description: "Up to four figures with their names." },
  Rows: { props: UI_PARTS.list.omit(plain), slots: [], description: "A short list." },
  Meal: { props: UI_PARTS.meal.omit(plain), slots: [], description: "One planned meal, as a plate or as a list to prepare." },
  Progress: { props: UI_PARTS.progress.omit(plain), slots: [], description: "Calories and macros so far against the target." },
  Note: { props: UI_PARTS.note.omit(plain), slots: [], description: "One short remark." },
  Actions: { props: z.object({}).strict(), slots: ["default"], description: "A row of Buttons." },
  Button: { props: z.object({ label: z.string().min(1).max(40), variant: z.enum(["primary", "outline", "quiet"]) }).strict(),
    slots: [], events: ["press"], description: "Does one thing when pressed." },
};
export const GENUI_ACTIONS = {
  say: { params: z.object({ text: z.string().min(1).max(2000) }).strict(), description: "Sends the text as the person's next message." },
};

export const genUiCatalog = defineCatalog(schema, { components: GENUI_COMPONENTS, actions: GENUI_ACTIONS });

export type GenUiComponentName = keyof typeof GENUI_COMPONENTS;
export type GenUiProps<K extends GenUiComponentName> = z.infer<(typeof GENUI_COMPONENTS)[K]["props"]>;
export type GenUiActionName = keyof typeof GENUI_ACTIONS;
export type GenUiActionParams<K extends GenUiActionName> = z.infer<(typeof GENUI_ACTIONS)[K]["params"]>;
