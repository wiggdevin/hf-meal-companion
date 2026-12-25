import type { UiNode } from "@/lib/coach/ui-blocks";
import { specBuilder, type GenUiSpec } from "@/lib/genui/spec";

/** The card tree the server stores with a reply, as a json-render spec. `live` turns false once the reply is not the last one. */
export function specFromUiNode(root: UiNode): GenUiSpec {
  const spec = specBuilder();
  let asked = 0;
  const add = (node: UiNode): string => {
    switch (node.type) {
      case "card": return spec.add("Card", { title: node.title }, { children: (node.children as UiNode[]).map(add) });
      case "text": { const { type: _, ...props } = node; return spec.add("Text", props); }
      case "metric_row": return spec.add("Metrics", { items: node.items });
      case "list": return spec.add("Rows", { rows: node.rows });
      case "food_item": return spec.add("Rows", { rows: [{ title: node.name, meta: node.detail,
        trailing: node.grams == null ? undefined : `${node.grams} g` }] });
      case "meal": { const { type: _, ...props } = node; return spec.add("Meal", props); }
      case "progress": return spec.add("Progress", { items: node.items });
      case "note": { const { type: _, ...props } = node; return spec.add("Note", props); }
      case "question": { const { type: _, ...props } = node, from = `/answer/${asked++}`;
        return spec.add("Question", { ...props, answer: { $bindState: from } }, { press: { name: "say", from } }); }
      case "link": return spec.add("Link", { page: node.page });
      case "button_group": return spec.add("Actions", {}, { visible: { $state: "/live" },
        children: node.actions.map(({ label, variant }) =>
          spec.add("Button", { label, variant }, { press: { name: "say", params: { text: label } } })) });
    }
  };
  return spec.build(add(root));
}
