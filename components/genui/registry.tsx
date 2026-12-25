"use client";

import { useBoundProp, useStateValue, type ComponentRenderer, type ComponentRenderProps } from "@json-render/react";
import NextLink from "next/link";
import { ArrowRight } from "lucide-react";
import DayRings from "@/components/jados/DayRings";
import GeneratedMeal from "@/components/jados/MealPanel";
import KcalText from "@/components/ui/KcalText";
import Note from "@/components/genui/Note";
import Question from "@/components/genui/Question";
import type { GenUiComponentName, GenUiProps } from "@/lib/genui/catalog";
import { PAGE_LINKS } from "@/lib/genui/pages";

type Part<K extends GenUiComponentName> = ComponentRenderProps<GenUiProps<K>>;

function AskedQuestion({ element: { props }, bindings, emit }: Part<"Question">) {
  const [, keep] = useBoundProp<string>(undefined, bindings?.answer), live = useStateValue<boolean>("/live") !== false;
  const refused = useStateValue<number>("/refused") ?? 0;
  return <Question ask={props.ask} pick={props.pick} options={props.options} live={live} refused={refused}
    onAnswer={(text) => { keep(text); emit("press"); }} />;
}

/** The React side of every part in lib/genui/catalog.ts. A part gets its props as JSON and fetches nothing. */
export const registry: { [K in GenUiComponentName]: ComponentRenderer<GenUiProps<K>> } = {
  Card: ({ element: { props }, children }: Part<"Card">) => <section className="gen-card">
    {props.title && <h3>{props.title}</h3>}{children}
  </section>,
  Text: ({ element: { props } }: Part<"Text">) => <p data-copy={props.variant}>{props.text}</p>,
  Metrics: ({ element: { props } }: Part<"Metrics">) => <dl className="gen-metrics">{props.items.map((item, i) => <div key={i}>
    <dt>{item.label}</dt><dd><KcalText text={item.value} />{item.delta && <small> {item.delta}</small>}</dd>
  </div>)}</dl>,
  Rows: ({ element: { props } }: Part<"Rows">) => <ol className="gen-list">{props.rows.map((row, i) => <li key={i}>
    <span>{row.title}{row.meta && <small>{row.meta}</small>}</span>{row.trailing && <strong>{row.trailing}</strong>}
  </li>)}</ol>,
  Meal: ({ element: { props } }: Part<"Meal">) => <GeneratedMeal node={{ type: "meal", ...props }} />,
  Progress: ({ element: { props } }: Part<"Progress">) => <DayRings type="progress" {...props} />,
  Note: ({ element: { props } }: Part<"Note">) => <Note {...props} />,
  Question: AskedQuestion,
  Link: ({ element: { props } }: Part<"Link">) => <NextLink href={PAGE_LINKS[props.page].href} className="gen-link">
    {PAGE_LINKS[props.page].label}<ArrowRight size={17} aria-hidden="true" />
  </NextLink>,
  Actions: ({ children }: Part<"Actions">) => <div className="gen-replies">{children}</div>,
  Button: ({ element: { props }, emit }: Part<"Button">) =>
    <button type="button" data-variant={props.variant} onClick={() => emit("press")}>{props.label}</button>,
};
