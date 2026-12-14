/**
 * The session state machine, its schema and the client come as one chunk, loaded on demand by
 * lib/sync/post-sync.ts and by components/training/TrainingArea.tsx. A value import of one of them from a
 * screen gives that screen's chunk a copy of its own, and the bundle budget counts both. So no static
 * import of the shell or of the screens may reach them. The built chunks are the proof
 * (scripts/bundle-budget.ts); this is the guard that runs on every change.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ON_DEMAND = ["lib/training/sessions-client.ts", "lib/training/session.ts", "lib/training/schema.ts",
  "lib/training/local-entries.ts"];

/** What `file` loads together with itself: value imports and re-exports, not types and not `import()`. */
function loadedWith(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  return source.statements.flatMap((node): string[] => {
    const typesOnly = ts.isImportDeclaration(node)
      ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword || onlyTypes(node.importClause?.namedBindings, node.importClause?.name)
      : ts.isExportDeclaration(node) && (node.isTypeOnly || onlyTypes(node.exportClause));
    const from = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier;
    if (typesOnly || !from || !ts.isStringLiteral(from) || !/^(@\/|\.)/.test(from.text)) return [];
    const base = from.text.startsWith("@/") ? from.text.slice(2) : path.join(path.dirname(file), from.text);
    return [".ts", ".tsx", "/index.ts"].map((ext) => base + ext).filter((f) => existsSync(f)).slice(0, 1);
  });
}
function onlyTypes(names?: ts.NamedImportBindings | ts.NamedExportBindings, byDefault?: ts.Identifier): boolean {
  return !byDefault && names !== undefined && (ts.isNamedImports(names) || ts.isNamedExports(names))
    && names.elements.length > 0 && names.elements.every((e) => e.isTypeOnly);
}
/** How `entry` reaches each module of its static graph. */
function graphOf(entry: string): Map<string, string[]> {
  const found = new Map([[entry, [entry]]]);
  for (const [file, way] of found) {
    for (const next of loadedWith(file)) if (!found.has(next)) found.set(next, [...way, next]);
  }
  return found;
}

describe("the training client ships once", () => {
  it.each([
    ["the Train page", "app/train/TrainView.tsx"],
    ["the session screens", "components/training/AccountTraining.tsx"],
    ["the sync pass of the app shell", "lib/sync/post-sync.ts"],
  ])("%s loads none of it with itself", (_name, entry) => {
    const graph = graphOf(entry);
    expect(ON_DEMAND.flatMap((file) => (graph.has(file) ? [graph.get(file)!.join(" > ")] : []))).toEqual([]);
  });

  it("the walk does see them where they are imported, and the files are where this says", () => {
    const graph = graphOf("lib/training/sessions-client.ts");
    expect(ON_DEMAND.filter((file) => !graph.has(file))).toEqual([]);
    expect(graphOf("components/training/AccountTraining.tsx").has("components/training/store.ts")).toBe(true);
  });

  it("the page leaves the screens out as well", () => {
    const graph = graphOf("app/train/TrainView.tsx");
    expect(graph.has("components/training/TrainingArea.tsx")).toBe(true);
    expect(graph.has("components/training/AccountTraining.tsx")).toBe(false);
  });

  it("keeps the Craft action cards out of the static coach shell", () => {
    const graph = graphOf("components/coach/CoachShell.tsx");
    expect(graph.has("components/coach/useCraftActions.tsx")).toBe(true);
    for (const file of ["components/coach/CraftActions.tsx", "components/training/NutritionReview.tsx",
      "components/training/ActivityShares.tsx", "lib/coach/craft-activity.ts"]) {
      expect(graph.has(file)).toBe(false);
    }
  });

  it("both parents ask for the same module", () => {
    for (const file of ["lib/sync/post-sync.ts", "components/training/TrainingArea.tsx"]) {
      expect(readFileSync(file, "utf8")).toContain('import("@/lib/training/sessions-client")');
    }
  });
});
