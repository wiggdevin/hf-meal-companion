import { emptyDay } from "@/lib/health/daily";
import type { DailyHealthRow } from "@/lib/health/contract";
import { type Snapshot, type Night, snapshotSchema } from "./schema";

// Accept literal, quoted CSV fields. Never evaluate spreadsheet cells or document markup.
function csv(line: string): string[] {
  const cells: string[] = [];
  let field = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (quoted && line[i+1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && line[i] === ",") { cells.push(field.trim()); field = ""; }
    else field += line[i];
  }
  if (quoted) throw new Error("Check quotes");
  return [...cells,field.trim()];
}

export function withNights(current: Snapshot, nights: Night[], today: string): Snapshot {
  if (!nights.length || nights.some(n => n.date > today) || new Set(nights.map(n=>n.date)).size !== nights.length) throw new Error("Check dates");
  const merged = [...new Map([...current.nights,...nights].map(n=>[n.date,n])).values()]
    .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,120);
  return snapshotSchema.parse({...current,nights:merged});
}

export function importText(raw: string, current: Snapshot, today: string): Snapshot {
  if (raw.length > 350000) throw new Error("Size");
  const text = raw.trim();
  if (text.startsWith("{")) {
    const data = snapshotSchema.parse(JSON.parse(text));
    if (data.nights.some(n=>n.date>today)) throw new Error("Future night");
    return data;
  }
  const [header,...rows] = text.split(/\r?\n/).filter(line=>line.trim());
  const keys = csv(header).map(k=>k.toLowerCase().replaceAll("_"," "));
  if (!rows.length || new Set(keys).size !== keys.length || !keys.includes("date")) throw new Error("Headers");
  const entries = rows.map(line=>{
    const fields = csv(line);
    if (fields.length!==keys.length) throw new Error("Columns");
    return Object.fromEntries(keys.map((k,i)=>[k,fields[i]])) as Record<string,string>;
  });
  if (keys.includes("finding")) {
    const records = entries.map(r=>({title:r.title,finding:r.finding,date:r.date,source:r.source,status:"unverified" as const}));
    return snapshotSchema.parse({...current,records:[...new Map([...records,...current.records].map(r=>[JSON.stringify([r.title,r.source,r.date,r.finding]),r])).values()]});
  }
  // Oura Trends "Total Sleep Duration" is in seconds. Explicit minutes are supported separately.
  return withNights(current, entries.map((r):Night=>{
    const number = (...names:string[]) => {
      const value = names.map(k=>r[k]).find(Boolean);
      return value ? Number(value) : null;
    };
    const seconds = number("total sleep duration");
    return { date:r.date, source:"oura_csv", sleep:seconds===null?number("sleep minutes"):Math.round(seconds/60),
      hrv:number("average hrv","average hrv (ms)","hrv"), pulse:number("lowest resting heart rate","resting heart rate","lowest heart rate","pulse"),
      readiness:number("readiness score","readiness") };
  }).filter(n=>[n.hrv,n.pulse,n.sleep,n.readiness].some(v=>v!==null)),today);
}

export function combineNights(rows:DailyHealthRow[],nights:Night[]):DailyHealthRow[] {
  const result = new Map(rows.map(row=>[row.local_date,row]));
  for (const n of nights) {
    const row = result.get(n.date) ?? emptyDay(n.date);
    const m = row.morning;
    // A linked provider can cover one signal without covering the others.
    result.set(n.date,{...row,readiness_score:row.readiness_score??n.readiness,morning:{
      minutes:m?.minutes??n.sleep,hrv:m?.hrv??n.hrv,rhr:m?.rhr??n.pulse,inBed:m?.inBed??null,disputed:m?.disputed??false,
      hrvSource:m?.hrv!=null?m.hrvSource:n.source,rhrSource:m?.rhr!=null?m.rhrSource:n.source,
      sleepSource:m?.minutes!=null?m.sleepSource:n.source,
    }});
  }
  return [...result.values()].sort((a,b)=>a.local_date.localeCompare(b.local_date));
}
