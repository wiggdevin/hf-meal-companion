import { emptyDay } from "@/lib/health/daily";
import type { DailyHealthRow } from "@/lib/health/contract";
import { csvNight } from "./ring-csv";
import { type Snapshot, type Night, nightSchema, snapshotSchema } from "./schema";

// Accept literal, quoted CSV fields. Never evaluate spreadsheet cells or document markup.
function csv(line: string, separator: string): string[] {
  const cells: string[] = [];
  let field = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') {
      if (quoted && line[i+1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && line[i] === separator) { cells.push(field.trim()); field = ""; }
    else field += line[i];
  }
  if (quoted) throw new Error("Check quotes");
  return [...cells,field.trim()];
}

export function withNights(current: Snapshot, nights: Night[], today: string): Snapshot {
  if (!nights.length || nights.some(n => n.date > today) || new Set(nights.map(n=>n.date)).size !== nights.length) throw new Error("Check dates");
  const byDate = new Map(current.nights.map(n=>[n.date,n]));
  for (const input of nights) {
    const n = nightSchema.parse(input), old = byDate.get(n.date);
    if (!old) { byDate.set(n.date,n); continue; }
    // Different files often contain different columns. A partial row can never erase a measurement.
    byDate.set(n.date,{
      ...n, sleep:n.sleep??old.sleep, pulse:n.pulse??old.pulse, hrv:n.hrv??old.hrv, readiness:n.readiness??old.readiness,
      sleepSource:n.sleep!=null?n.sleepSource??n.source:old.sleepSource??old.source,
      pulseSource:n.pulse!=null?n.pulseSource??n.source:old.pulseSource??old.source,
      hrvSource:n.hrv!=null?n.hrvSource??n.source:old.hrvSource??old.source,
      steps:n.steps??old.steps, active:n.active??old.active, inBed:n.inBed??old.inBed,
      detail:{...old.detail,...Object.fromEntries(Object.entries(n.detail ?? {}).filter(([,v])=>v!=null))},
    });
  }
  const merged = [...byDate.values()]
    .sort((a,b)=>b.date.localeCompare(a.date)).slice(0,120);
  return snapshotSchema.parse({...current,nights:merged});
}

export function importText(raw: string, current: Snapshot, today: string, fileName = ""): Snapshot {
  if (raw.length > 2000000) throw new Error("Size");
  const text = raw.trim();
  if (text.startsWith("{")) {
    if (raw.length > 350000) throw new Error("Size");
    const data = snapshotSchema.parse(JSON.parse(text));
    if (data.nights.some(n=>n.date>today)) throw new Error("Future night");
    return data;
  }
  const [header,...rows] = text.split(/\r?\n/).filter(line=>line.trim());
  const separator = header.includes(";") ? ";" : ",";
  const keys = csv(header,separator).map(k=>k.toLowerCase().replaceAll("_"," ").replace(/\s+/g," "));
  if (!rows.length || new Set(keys).size !== keys.length || (!keys.includes("date") && !keys.includes("day"))) throw new Error("Headers");
  // Membership exports name many columns simply "score". Disambiguate
  // only on an exact table name; never guess which score from the value.
  const scoreKind = /^daily[_ -](activity|sleep|readiness)\.csv$/i.exec(fileName)?.[1]?.toLowerCase();
  if (scoreKind && keys.includes("score") && !keys.includes(scoreKind+" score")) keys[keys.indexOf("score")]=scoreKind+" score";
  const entries = rows.map(line=>{
    const fields = csv(line,separator);
    if (fields.length!==keys.length) throw new Error("Columns");
    return Object.fromEntries(keys.map((k,i)=>[k,fields[i]])) as Record<string,string>;
  });
  if (keys.includes("finding")) {
    const records = entries.map(r=>({title:r.title,finding:r.finding,date:r.date,source:r.source,status:"unverified" as const}));
    return snapshotSchema.parse({...current,records:[...new Map([...records,...current.records].map(r=>[JSON.stringify([r.title,r.source,r.date,r.finding]),r])).values()]});
  }
  return withNights(current, entries.map(csvNight).filter(n=>n!==null),today);
}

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
