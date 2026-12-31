# Generated UI is drawn by json-render (2026-12-24)

The owner asked for generative UI as the new chat, built on a library from the repository catalog, and used
throughout the app. This replaces the last sentence of ruling Q6 in `2026-09-19-chat-first-rulings.md`
("No json-render / A2UI now"). The rest of Q6 stands.

| Question | Decision |
|---|---|
| Library | `vercel-labs/json-render` 0.24.0 (`@json-render/core`, `@json-render/react`, Apache-2.0). It draws a flat JSON spec with a closed list of parts, and has state, conditions and actions. |
| Who writes the spec | Our code, never the model. The model still picks parts and small arguments, and the server fills in every number (Q6). |
| Where the parts are | `lib/genui/catalog.ts` lists each part, what it may be given, and each action. `components/genui/registry.tsx` has the React side. |
| What reaches the phone | The renderer and the registry, about 11 KB (22 KB until 2026-12-31, when the browser build left out the prompt writer: `lib/genui/core-in-browser.ts`). The catalog stays on the server; the phone imports its types only. |
| What is stored | The same `ui` block as before. The phone turns it into a spec (`lib/genui/from-ui-block.ts`), so older answers look the same. |

To add a part: add its props to the catalog, its component to the registry, and a line to
`tests/genui/catalog.test.ts`. A part takes JSON, fetches nothing, and never opens a dialog.
