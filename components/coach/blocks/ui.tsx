"use client";

import type { CoachBlockContext } from "@/components/coach/blocks/context";
import type { UiBlockV1, UiNode, UiNoteNode } from "@/lib/coach/ui-blocks";
import KcalText from "@/components/ui/KcalText";
import GeneratedMeal from "@/components/jados/MealPanel";
import DayRings from "@/components/jados/DayRings";

export function UiNote({ node, bare = false }: { node: UiNoteNode; bare?: boolean }) {
  return <div data-ui-note="true" className={bare ? "flex flex-col gap-1 text-body-md text-charcoal" : "gen-note"}>
    {node.eyebrow && <p className="m-0 text-eyebrow font-semibold uppercase tracking-eyebrow">{node.eyebrow}</p>}
    <p className="m-0">{node.text}</p>
  </div>;
}

function Node({ node, ctx }: { node: UiNode; ctx: CoachBlockContext }) {
  switch (node.type) {
    case "card":
      return <section className="gen-card">
        {node.title && <h3>{node.title}</h3>}
        {node.children.map((child, i) => <Node key={i} node={child as UiNode} ctx={ctx} />)}
      </section>;
    case "text":
      return <p data-copy={node.variant}>{node.text}</p>;
    case "metric_row":
      return <dl className="gen-metrics">
        {node.items.map((item, i) => <div key={i}>
          <dt>{item.label}</dt>
          <dd><KcalText text={item.value} />{item.delta && <small> {item.delta}</small>}</dd>
        </div>)}
      </dl>;
    case "food_item":
    case "list": {
      const rows = node.type === "list" ? node.rows : [{
        title: node.name, meta: node.detail, trailing: node.grams != null ? `${node.grams} g` : undefined,
      }];
      return <ol className="gen-list">{rows.map((row, i) => <li key={i}>
        <span>{row.title}{row.meta && <small>{row.meta}</small>}</span>
        {row.trailing && <strong>{row.trailing}</strong>}
      </li>)}</ol>;
    }
    case "meal":
      return <GeneratedMeal node={node} />;
    case "progress":
      return <DayRings {...node} />;
    case "note":
      return <UiNote node={node} />;
    case "button_group":
      // Suggestions are replies only. A card never applies changes on its own.
      if (!ctx.isLatestAssistant) return null;
      return <div className="gen-replies">
        {node.actions.map((action) => <button key={action.id} type="button" data-variant={action.variant}
          onClick={() => ctx.sendText(action.label)}>{action.label}</button>)}
      </div>;
  }
}

export default function UiBlock({ block, ctx }: { block: UiBlockV1; ctx: CoachBlockContext }) {
  return <div className="dash-answer"><Node node={block.root} ctx={ctx} /></div>;
}
