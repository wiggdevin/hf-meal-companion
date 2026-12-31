/* eslint-disable @typescript-eslint/no-require-imports -- the bundler loads this file with require() */
// Loader for the browser build (next.config.ts): packs lib/food-db.json by column, so the phone loads a quarter less for the same foods.
// The server and the tests read the JSON itself. The build stops when a packed row is not the row of the JSON.
const { isDeepStrictEqual } = require("node:util");
const { runInThisContext } = require("node:vm");

const COLUMN = "\u0001", PART = "\u0002";
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const MACROS = ["kcal", "protein", "carbs", "fat", "fiber"];

/** One text: a column for each field, a line for each food. An id that its name spells stays empty. */
function pack(foods) {
  const column = (value) => foods.map(value).join("\n");
  return [
    column((f) => (f.id === slug(f.name) ? "" : f.id)), column((f) => f.name), column((f) => f.category), column((f) => f.sr),
    column((f) => (f.fdcId === undefined ? "" : JSON.stringify(f.fdcId))), column((f) => (f.srCategory === undefined ? "" : JSON.stringify(f.srCategory))),
    ...MACROS.map((key) => column((f) => f.per100g[key])),
    column((f) => f.portions.map((p) => p.label).join(PART)), column((f) => f.portions.map((p) => p.grams).join(PART)), column((f) => f.portions.map((p) => (p.isDefault ? 1 : "")).join(PART)),
  ].join(COLUMN);
}

/** Runs on the phone, so it stands on its own. */
const unpack = `(text) => {
  const [id, name, category, sr, fdcId, srCategory, kcal, protein, carbs, fat, fiber, label, grams, first] = text.split("\\u0001").map((c) => c.split("\\n"));
  const slug = ${slug};
  return name.map((n, i) => {
    const g = grams[i].split("\\u0002"), d = first[i].split("\\u0002");
    return { id: id[i] || slug(n), name: n, category: category[i], sr: sr[i], ...(fdcId[i] && { fdcId: JSON.parse(fdcId[i]) }), ...(srCategory[i] && { srCategory: JSON.parse(srCategory[i]) }),
      per100g: { kcal: +kcal[i], protein: +protein[i], carbs: +carbs[i], fat: +fat[i], fiber: +fiber[i] },
      portions: label[i].split("\\u0002").map((l, n) => ({ label: l, grams: +g[n], ...(d[n] && { isDefault: true }) })) };
  });
}`;

module.exports = function packFoodDb(source) {
  // The bundler keeps built files between deploys, and would not notice a change in this one.
  this?.addDependency?.(__filename);
  // `flags` are old verdicts that lib/food-db.ts drops.
  const foods = JSON.parse(source).map(({ flags: _flags, ...food }) => food), text = JSON.stringify(pack(foods));
  const packed = runInThisContext(`(${unpack})(${text})`);
  const wrong = foods.find((food, i) => !isDeepStrictEqual(food, packed[i]));
  if (wrong || packed.length !== foods.length) throw new Error(`food-db.json: "${wrong?.name ?? "a food"}" does not survive scripts/build/pack-food-db.cjs`);
  return `const unpack = ${unpack};\nexport default unpack(${text});\n`;
};
