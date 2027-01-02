/* eslint-disable @typescript-eslint/no-require-imports -- Turbopack loads this file with require() */
// The model call, grounding and replay validation only run on the server.
// Keep the same card/label functions in both builds, including their imports,
// instead of maintaining a separate copy of the registry for the phone.
const ts = require("typescript");
const server = new Set(["input","replay","ground","normalizeInput","normalizeReplay","expand","intent","fastPath"]);
module.exports = function actionCards(source) {
  if (!source.includes("ground") || !source.includes("card")) return source;
  const root = ts.createSourceFile("action.ts",source,ts.ScriptTarget.Latest,true);
  const edits = [];
  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const keys = new Set(node.properties.map(p=>p.name?.getText(root)));
      if (keys.has("card") && keys.has("ground") && keys.has("kind")) {
        for (const p of node.properties) if(server.has(p.name?.getText(root))) {
          edits.push([p.getStart(root),p.end]);
        }
        return;
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(root);
  for (const [a,b] of edits.reverse()) source=source.slice(0,a)+source.slice(b).replace(/^\s*,/,"");
  return source;
};
