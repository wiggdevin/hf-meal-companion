/**
 * Takes the place of schemas.ts in the browser build (next.config.ts). The registry builds the schemas of all actions as
 * soon as it loads, but the phone takes only the cards from it: what the model wrote is checked on the server.
 */
const missing = (): never => { throw new Error("The action schemas are not in the browser build (lib/coach/actions/schemas-in-browser.ts)"); };
const schema = { parse: missing, safeParse: missing };
export const buildActionSchemas = () => ({ strict: schema, flat: schema, provider: schema, replay: schema, wireFor: () => schema });
