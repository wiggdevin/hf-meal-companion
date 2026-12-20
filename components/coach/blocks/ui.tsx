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
  if (node.type === "card") return <section className="gen-card">
    {node.title && <h3>{node.title}</h3>}
    {node.children.map((c, i) => <Node key={i} node={c as UiNode} ctx={ctx} />)}
  </section>;
  if (node.type === "text") return <p data-copy={node.variant}>{node.text}</p>;
  if (node.type === "metric_row") return <dl className="gen-metrics">{node.items.map((item, i) => <div key={i}>
    <dt>{item.label}</dt><dd><KcalText text={item.value} />{item.delta && <small> {item.delta}</small>}</dd>
  </div>)}</dl>;
  if (node.type === "food_item" || node.type === "list") {
    const rows = node.type === "list" ? node.rows
      : [{ title: node.name, meta: node.detail, trailing: node.grams != null ? `${node.grams} g` : undefined }];
    return <ol className="gen-list">{rows.map((r, i) => <li key={i}>
      <span>{r.title}{r.meta && <small>{r.meta}</small>}</span>{r.trailing && <strong>{r.trailing}</strong>}
    </li>)}</ol>;
  }
  if (node.type === "meal") return <GeneratedMeal node={node} />;
  if (node.type === "progress") return <DayRings {...node} />;
  if (node.type === "note") return <UiNote node={node} />;
  return ctx.isLatestAssistant ? <div className="gen-replies">
    {node.actions.map((a) => <button key={a.id} type="button" data-variant={a.variant}
      onClick={() => ctx.sendText(a.label)}>{a.label}</button>)}
  </div> : null;
}
export default function UiBlock({ block, ctx }: { block: UiBlockV1; ctx: CoachBlockContext }) {
  return <div className="dash-answer"><Node node={block.root} ctx={ctx} /></div>;
}
