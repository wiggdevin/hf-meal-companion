"use client";
import { useRef, useState, type FormEvent, type Ref } from "react";
import { flushSync } from "react-dom";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Field from "@/components/ui/Field";
import { movementGuideFor } from "@/lib/training/movement-guide";
import { exerciseKey } from "@/lib/training/shared";
import { allCatalogMovements, movementCategory, type Equipment, type MovementCategory } from "@/lib/training/strength-program";
import { focusAfter } from "../place";
import { Aside, MovementArt } from "../ui";

const GROUPS: readonly [MovementCategory | "all", string][] = [["all", "All"], ["squat", "Legs"], ["hinge", "Hips"],
  ["push", "Push"], ["pull", "Pull"], ["core", "Core"], ["mobility", "Mobility"]];
const FIRST_LOOK = 8;
/** Pick a movement by its picture, or type any name: the field narrows the pictures and is also the free entry. */
export default function ExercisePicker({ ref, first = false, title = first ? "First exercise" : "Switch or add exercise", equipment, from = allCatalogMovements(equipment), onChoose }: {
  ref: Ref<HTMLDivElement>; first?: boolean; title?: string; /** The pictures shown first. A search goes through all of them. */ from?: readonly string[];
  /** What they train with: its pictures come first. */ equipment?: Equipment; onChoose: (ex: string) => void;
}) {
  const [name, setName] = useState("");
  const [group, setGroup] = useState<MovementCategory | "all">("all");
  const [all, setAll] = useState(false);
  const grid = useRef<HTMLUListElement>(null);
  const words = exerciseKey(name).split(" ").filter(Boolean);
  const found = (words.length > 0 ? allCatalogMovements(equipment) : from).filter((m) => (group === "all" || movementCategory(m) === group)
    && words.every((w) => exerciseKey(m).includes(w)));
  const shown = all || words.length > 0 ? found : found.slice(0, FIRST_LOOK);
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) onChoose(name.trim()); };
  return <div ref={ref} tabIndex={-1} role="group" aria-label={title} className="outline-none"><CardFrame as="section" title={title}>
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <Field id="exercise-name" label="Exercise" placeholder="Search, or type your own"
        value={name} maxLength={120} autoComplete="off" enterKeyHint="done" onChange={(e) => setName(e.target.value)} />
      {name.trim() && <Button variant="primary" type="submit">Use this exercise</Button>}</form>
    <div className="lift-groups" role="group" aria-label="Kind of movement">{GROUPS.map(([k, label]) => (
      <Chip key={k} className="shrink-0" selected={group === k} onClick={() => { setGroup(k); setAll(false); }}>{label}</Chip>))}</div>
    {found.length > 0 ? <ul ref={grid} className="lift-grid">{shown.map((m) => <li key={m}>
      <button type="button" onClick={() => onChoose(m)}>
        <span className="lift-grid-art"><MovementArt exercise={m} size="lg" decorative /></span>
        <span className="text-caption font-semibold">{m}</span>
        <span className="text-tiny text-muted">{movementGuideFor(m).equipmentLabel}</span></button></li>)}</ul>
      : <Aside>Not in the library. You can still use this name: type it the same way each time, so you see what you did last time.</Aside>}
    {shown.length < found.length && <Button variant="tertiary" onClick={({ currentTarget }) => {
      flushSync(() => setAll(true)); focusAfter(currentTarget, grid.current?.children[shown.length]?.querySelector("button")); }}>{`Show all ${found.length}`}</Button>}
  </CardFrame></div>;
}
