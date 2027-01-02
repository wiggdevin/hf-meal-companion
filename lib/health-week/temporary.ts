import type { Snapshot } from "./schema";

type Plan = Pick<Snapshot,"temporary"|"adjustment">;
export function temporaryOn(s: Plan | null | undefined, date: string) {
  const t=s?.temporary;
  return t && date>=t.from && date<=t.through ? t : undefined;
}
export function effortOn(s: Plan | null | undefined, date: string) {
  const single=s?.adjustment?.date===date?s.adjustment.mode:null;
  const period=temporaryOn(s,date);
  if(period?.kind==="break") return "rest";
  return single ?? (period ? "easy" : null);
}
