"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import type { GenUiProps } from "@/lib/genui/catalog";

const both = (chosen: readonly string[]) => chosen.length < 2 ? chosen.join("")
  : `${chosen.slice(0, -1).join(", ")} and ${chosen.at(-1)}`;

/** A question to answer by tapping. It stays readable, with what was chosen, once it is answered. `refused` goes up when an answer was not sent. */
export default function Question({ ask, pick, options, live, refused = 0, onAnswer }: Omit<GenUiProps<"Question">, "answer"> & {
  live: boolean; refused?: number; onAnswer: (text: string) => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]), [sentAt, setSentAt] = useState(refused), many = pick === "many";
  const tap = (option: string) => {
    if (!many) { setChosen([option]); setSentAt(refused); onAnswer(option); return; }
    setChosen((cur) => cur.includes(option) ? cur.filter((o) => o !== option) : options.filter((o) => o === option || cur.includes(o)));
  };
  return <fieldset className="gen-question" data-pick={pick} disabled={!live}>
    <legend>{ask}</legend>
    {options.map((option) => {
      const on = chosen.includes(option) && (many || sentAt === refused);
      return <button key={option} type="button" className="gen-choice" data-chosen={on || undefined}
        {...(many ? { role: "checkbox", "aria-checked": on } : { "aria-pressed": on })} onClick={() => tap(option)}>
        <i aria-hidden="true"><Check size={14} strokeWidth={3} /></i>{option}
      </button>;
    })}
    {many && live && <button type="button" className="gen-send" disabled={!chosen.length} onClick={() => onAnswer(both(chosen))}>
      {chosen.length ? `Send ${chosen.length}` : "Pick what fits"}
    </button>}
  </fieldset>;
}
