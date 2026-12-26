import type { Spec } from "@json-render/core";
import type { GenUiActionName, GenUiActionParams, GenUiComponentName, GenUiProps } from "@/lib/genui/catalog";

/** What a generated screen may ask the app to do. The catalog (server and tests) checks the arguments. */
export const GENUI_ACTION_NAMES = ["say"] as const satisfies readonly GenUiActionName[];

export type GenUiAction = { [K in GenUiActionName]: { name: K; params: GenUiActionParams<K> } }[GenUiActionName];
export type GenUiSpec = Spec;

type Element = Spec["elements"][string];
type Extra = Pick<Element, "children" | "visible"> & { press?: GenUiAction };

/** Builds a json-render spec part by part, with the props of each part checked by the compiler. */
export function specBuilder() {
  const elements: Spec["elements"] = {};
  let made = 0;
  return {
    add<K extends GenUiComponentName>(type: K, props: GenUiProps<K>, { press, ...extra }: Extra = {}): string {
      const key = `p${made++}`;
      elements[key] = { type, props: props as Record<string, unknown>, children: [], ...extra,
        ...(press ? { on: { press: { action: press.name, params: press.params } } } : {}) };
      return key;
    },
    build: (root: string, state: Record<string, unknown> = {}): GenUiSpec => ({ root, elements, state }),
  };
}
