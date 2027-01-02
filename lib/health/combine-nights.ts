import type { DailyHealthRow } from "./contract";
import { emptyDay } from "./daily";
import type { Night } from "@/lib/health-week/schema";

const provider = (source: Night["source"]) => source === "oura_sync" ? "oura" : source;

export function combineNights(rows:DailyHealthRow[],nights:Night[]):DailyHealthRow[] {
  const result = new Map(rows.map(row=>[row.local_date,row]));
  for (const n of nights) {
    const row = result.get(n.date) ?? emptyDay(n.date);
    const m = row.morning;
    // A linked provider can cover one signal without covering the others.
    result.set(n.date,{...row,readiness_score:row.readiness_score??n.readiness,
      steps:row.steps??n.steps??null,active_kcal:row.active_kcal??n.active??null,detail:{...n.detail,...row.detail},morning:{
      minutes:m?.minutes??n.sleep,hrv:m?.hrv??n.hrv,rhr:m?.rhr??n.pulse,inBed:m?.inBed??n.inBed??null,disputed:m?.disputed??false,
      hrvSource:m?.hrv!=null?m.hrvSource:provider(n.hrvSource??n.source),rhrSource:m?.rhr!=null?m.rhrSource:provider(n.pulseSource??n.source),
      sleepSource:m?.minutes!=null?m.sleepSource:provider(n.sleepSource??n.source),
    }});
  }
  return [...result.values()].sort((a,b)=>a.local_date.localeCompare(b.local_date));
}
