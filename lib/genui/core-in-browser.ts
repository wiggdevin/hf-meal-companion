/**
 * Takes the place of @json-render/core in the browser build (next.config.ts). The renderer defines its schema for model
 * prompts as soon as it loads, and that call brings the whole prompt writer to the phone. Our code writes every spec
 * (docs/decisions/2026-12-24-generative-ui-json-render.md), so here the schema is empty. All else is the real package.
 */
// By its path, because the name leads back to this file.
export * from "../../node_modules/@json-render/core/dist/index.mjs";
/** Only what the renderer reads while it loads. */
export const defineSchema = () => ({ createCatalog: () => ({ zodSchema: () => undefined }) });
