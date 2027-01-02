/**
 * Takes the place of zod's JSON Schema writer in the browser build (next.config.ts). Every zod schema carries the writer
 * along, but only the server writes one, for a model (lib/ai/json-schema.ts). Checking a value never asks for it.
 */
// By its path, because the name leads back to this file. A schema reads its own limits with it (`minLength`, `maxValue`).
export { aggregateChecks } from "../node_modules/zod/v4/core/json-schema-processors.js";

const missing = (): never => { throw new Error("zod's JSON Schema writer is not in the browser build (lib/json-schema-in-browser.ts)"); };
export const toJSONSchema = missing, createToJSONSchemaMethod = () => missing, createStandardJSONSchemaMethod = () => missing;
export {
  missing as anyProcessor, missing as arrayProcessor, missing as bigintProcessor, missing as booleanProcessor, missing as catchProcessor,
  missing as customProcessor, missing as dateProcessor, missing as defaultProcessor, missing as enumProcessor, missing as fileProcessor,
  missing as functionProcessor, missing as intersectionProcessor, missing as lazyProcessor, missing as literalProcessor, missing as mapProcessor,
  missing as nanProcessor, missing as neverProcessor, missing as nonoptionalProcessor, missing as nullProcessor, missing as nullableProcessor,
  missing as numberProcessor, missing as objectProcessor, missing as optionalProcessor, missing as pipeProcessor, missing as prefaultProcessor,
  missing as promiseProcessor, missing as readonlyProcessor, missing as recordProcessor, missing as setProcessor, missing as stringProcessor,
  missing as successProcessor, missing as symbolProcessor, missing as templateLiteralProcessor, missing as transformProcessor,
  missing as tupleProcessor, missing as undefinedProcessor, missing as unionProcessor, missing as unknownProcessor, missing as voidProcessor,
};
