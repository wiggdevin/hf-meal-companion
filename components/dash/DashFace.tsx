"use client";

import { useId } from "react";
import { AudioLines, Check, Ellipsis, MessageCircleQuestion, Plus, Repeat, Scan, Search, Star } from "lucide-react";
import { companions, expressions, type Companion, type Expression } from "./companions";
import { useAppearance } from "./use-appearance";

const icons = {
  idle: Star, listen: AudioLines, look: Scan, think: Ellipsis, search: Search,
  act: Plus, done: Check, unsure: MessageCircleQuestion, error: Repeat,
};

export function StateName({ state }: { state: Expression }) {
  const Icon = icons[state];
  return <span className="dash-state" data-expression={state}>
    <Icon size={16} aria-hidden="true" />{expressions[state][0]}
  </span>;
}

export function DashFace({ skin, state = "idle", size = 42 }: {
  skin: Companion; state?: Expression; size?: number;
}) {
  const id = useId();
  const { x, y } = companions[skin];
  return <span aria-hidden="true" className="dash-face" data-skin={skin} data-expression={state}>
    <svg viewBox="0 0 104 104" width={size} height={size} fill="none">
      <defs>
        <radialGradient id={id + "eye"} cx=".4" cy=".27" r=".78">
          <stop stopColor="white" /><stop offset=".43" stopColor="var(--dash-cream)" />
          <stop offset=".8" stopColor="var(--tint)" /><stop offset="1" stopColor="var(--dash-edge)" />
        </radialGradient>
        <linearGradient id={id + "rim"} x2=".75" y2="1">
          <stop stopColor="white" /><stop offset=".53" stopColor="var(--tint)" />
          <stop offset="1" stopColor="var(--dash-edge)" />
        </linearGradient>
      </defs>
      <g className="satellite">
        <ellipse cx="52" cy="52" rx="48" ry="46" stroke={`url(#${id}rim)`} strokeWidth="1.4" strokeDasharray="206 17 32 40" />
        <circle r="4" cx="10" cy="30" fill="var(--tint)" />
      </g>
      <g className="kernel">
        {skin === "dash" ? <>
          <path d="M52 11C82 11 97 39 91 63C88 81 71 92 56 92C26 95 7 74 12 49C15 28 29 12 52 11Z" fill={`url(#${id}eye)`} />
          <path d="M24 40Q35 16 57 18" stroke="white" strokeLinecap="round" strokeWidth="4" opacity=".8" />
        </> : <image href={`/dash/${skin}.webp`} width="104" height="104" />}
        <g transform={`translate(${x - 52} ${y - 54})`} stroke="var(--dash-ink)" strokeLinecap="round" strokeLinejoin="round">
          <path className="dash-eyes" d={expressions[state][1]} strokeWidth="7.4" />
          {skin !== "dash" && <path strokeWidth="2.3" d={state === "unsure" || state === "error"
            ? "M48 67Q52 63 56 67" : state === "listen" ? "M51 66h2" : "M47 64Q52 71 57 64"} />}
        </g>
      </g>
    </svg>
  </span>;
}

export default function CompanionFace({ state, size }: { state?: Expression; size?: number }) {
  const { skin, look } = useAppearance();
  return <span className="dash-avatar" data-look={look}><DashFace skin={skin} state={state} size={size} /></span>;
}
