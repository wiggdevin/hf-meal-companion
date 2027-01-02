import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-emergency";
import { asksMedicineEmergency } from "@/lib/coach/onboarding-safety";
import type { recoveryWeek } from "@/lib/health/recovery-week";
import { shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { workoutOnDate } from "./workout-edits";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { cardioPlan } from "@/lib/training/cardio-plan";
import { setPlan } from "@/lib/training/set-plan";
import { habitIdeas } from "./habits";
import type { Snapshot } from "./schema";

type Recovery = ReturnType<typeof recoveryWeek>;
type Sessions = Parameters<typeof setPlan>[5] | "offline" | null;

function morning(r: Recovery) {
  const lines: string[] = [];
  if (r.sleep !== null) lines.push(`Sleep · ${Math.floor(r.sleep / 60)} h ${r.sleep % 60} min`);
  if (r.readiness !== null) lines.push(`Readiness · ${r.readiness}/100`);
  function vital(name: string, v: Recovery["hrv"], unit: string) {
    if (v.value === null) return;
    const usual = v.baseline === null ? `${v.count} of 7 prior days recorded from the same source for a baseline`
      : `usual ${v.baseline} ${unit} over ${v.count} prior days`;
    lines.push(`${name} · ${v.value} ${unit} (${usual})`);
  }
  vital("HRV", r.hrv, "ms");
  vital("Resting pulse", r.rhr, "bpm");
  if (r.steps !== null) lines.push(`Steps · ${r.steps}`);
  if (r.active !== null) lines.push(`Active energy · ${r.active} kcal`);
  const absent = [r.sleep === null && "sleep", r.hrv.value === null && "HRV", r.rhr.value === null && "resting pulse",
    r.readiness === null && "readiness", r.steps === null && "steps", r.active === null && "active energy"].filter(Boolean);
  if (absent.length) lines.push("Missing today · "+absent.join(", ")+".");
  if (r.hrv.value === null || r.sleep === null || r.rhr.value === null || r.readiness === null)
    lines.push("Log this morning’s numbers above or import a CSV under Account records.");
  return [r.summary, ...lines].join("\n");
}

export function safetyReply(input: string): string | null {
  const q = input.toLowerCase().replaceAll("’","'").replace(/\s+/g," ").trim();
  if (asksMedicineEmergency(q) || /overdose|took too (many|much)|double dose/.test(q)) return MEDICINE_EMERGENCY_REPLY;
  if ((/chest/.test(q)&&/pain|pressure|tight|hurt|ache|discomfort|heavy|burn|crush/.test(q)) ||
      /faint|pass(ed|ing)? out|black(ed|ing)? out|breathless|short(ness)? of breath|struggl.*breath|breath.*(hard|difficult)|can.{0,12}breath|trouble breathing|difficulty breathing/.test(q))
    return "Stop exercising. If this is happening now, call local emergency services immediately.";
  if (/dizz|lightheaded|light-headed|feel faint|swollen|swelling|palpitation/.test(q))
    return "Pause training and contact your clinician. Seek urgent help for fainting, severe symptoms, chest pressure or trouble breathing.";
  if (/should i (take(?! (?:it easy|a (?:rest|break|walk)|today off)(?: today)?[?.!]*$)|start(?! (?:my|the) (?:routine|workout|session)(?: today)?[?.!]*$)|stop|use|combine)|can i (take(?! (?:it easy|a (?:rest|break|walk)|today off)(?: today)?[?.!]*$)|combine|mix)|side effect|contraindic|safe|medical|missed my|dose|dosage|interact|safe (for|with|to)|diagnos|prescri|treat|stop taking|how much .*take|start taking|increase my med/.test(q))
    return "Ask your clinician or pharmacist before changing medicine or starting a supplement. A report cannot establish a diagnosis, safe dose or interaction.";
  // A lookup is not exercise clearance. Never infer readiness from descriptions of symptoms.
  if (/hurt|pain|symptom|unwell|sick|fever|injur|pressure|nause|weak|fatigue|illness|bleed|cramp/.test(q) && /workout|train|exercis|lift|run|today/.test(q))
    return "Hold off on training and check with your clinician about symptoms. A daily score cannot clear you for exercise.";
  return null;
}

export function answer(input:string,s:Snapshot,today:string,r:Recovery,sessions:Sessions=[],program?:ProgramDoc|null):string {
  const q = input.toLowerCase().replaceAll("’","'").replace(/\s+/g," ").trim();
  const safety = safetyReply(q);
  if (safety) return safety;
  if (/^(what should i focus on|what can i improve|habit ideas|optimi[zs]e my routine)\??$/.test(q))
    return [r.summary,...habitIdeas(s).slice(0,3).map(x=>x.title+" · "+x.habit)].join("\n");
  const report = /\b(reports?|results?|genes?|genetic|findings?|dna|traits?)\b/.test(q);
  const meds=s.items.filter(x=>q.includes(x.name.toLowerCase()));
  if (!report && (meds.length || /supplement|medicine|medication|regimen|taking|my meds/.test(q)))
    return (meds.length?meds:s.items).map(x=>`${x.name} · ${x.status} · ${x.date}. ${x.note}`).join("\n") || "No items on file.";
  const lookup=q.replace(/[?.!]$/,"").replace(/^(what is |what's |show (me )?|what are |tell me )/,"").replace(/^my /,"");
  const index=WEEKDAYS.findIndex(w=>q.includes(w.toLowerCase()));
  const tomorrow=lookup.includes("tomorrow");
  const dayName=index>=0?WEEKDAYS[index].toLowerCase():tomorrow?"tomorrow":"today";
  const clearPlan=["workout","plan","exercises","training","sets","reps","routine","session","weights","sets and reps"];
  if (lookup===dayName || clearPlan.some(t=>[t,dayName+"'s "+t,dayName+" "+t,t+" "+dayName,t+" on "+dayName,t+" for "+dayName].includes(lookup))) {
    const date=shiftCalendarDay(today,index>=0?(index-weekdayIndex(today)+7)%7:Number(tomorrow));
    const start=program?.schedule.start??s.start;
    if(date<start||date>=shiftCalendarDay(start,28))return "No active four-week block for that date. Check the dates under Training.";
    const day=workoutOnDate(s,date,program);
    if(!day) return "No session saved for that day.";
    const mode=date===today&&s.adjustment?.date===today?s.adjustment.mode:"usual";
    if(mode==="rest") return "Rest today · "+date+"\nSkip the planned session. Tomorrow’s plan is unchanged.";
    if(day.kind==="rest")return day.name+" · "+date+"\nRest day.";
    if(day.kind==="cardio") return [day.name+" · "+date,cardioPlan(day.minutes,date===today?r.status:"normal",mode).text,
      date===today && (mode==="usual"||r.status!=="normal") && r.summary].filter(Boolean).join("\n");
    const week=1+Math.floor((Date.parse(date)-Date.parse(start))/604800000);
    const targets=day.exercises.map(goal=>{
      const plan=setPlan(goal,week,date,today,r.status,sessions && sessions!=="offline" ? sessions : [],mode);
      const range=goal.low===goal.high?goal.low:`${goal.low}–${goal.high}`;
      const sets=Array.from({length:plan.count},(_,i)=>plan.reps[i]??range).join(" / ");
      return [goal.name,[plan.load,sets+" "+goal.unit].filter(Boolean).join(" · "),Array.isArray(sessions)&&plan.reason].filter(Boolean).join(" · ");
    });
    const sync=sessions==="offline"?"Sync your sessions for weights.":sessions===null?"Checking recent sets…":"";
    const advice = date===today && r.status==="ease" ? "Keep it easy or rest. No increases." : mode==="short" ? "Fewer sets. Keep warm-ups, rest breaks and your usual effort limit."
      : mode==="easy" ? "Easy effort only. No progression. Rest if you need to." : day.note;
    return [day.name+" · "+date+" · "+day.minutes+" min maximum",date===today&&(mode==="usual"||r.status!=="normal")&&r.summary,advice,...targets,date===today&&targets.length>0&&sync].filter(Boolean).join("\n");
  }
  // Only an explicit reading lookup can include today's recovery prompt.
  if (/^(?:(?:what (?:does|do|is|was|are)|what's|how (?:was|is|did i|are)|how's|show(?: me)?|tell me about) )?(?:my |today's )?(?:oura |resting )?(?:hrv|heart rate variability|recovery|readiness|pulse|heart rate|sleep|steps|active energy|oura)(?: score| data| numbers)?(?: say| look| compare| mean)?(?: today| this morning| last night| to (?:my )?(?:usual|baseline))?[?.!]?$/i.test(q))
    return morning(r);
  const words=q.split(/[^a-z0-9]+/).filter(w=>w.length>2 && !/^(the|what|does|say|about|for|are|and|can|how|you|tell|with|have|did|show|result|results|report|mean|gene|genetic|genes|risk|your|findings|anything|test)$/.test(w));
  const vitamins=q.match(/\bvitamin\s+[a-z]\d{0,2}\b/g);
  const hits=s.records.map(x=>{
    const title=x.title.toLowerCase();
    // A one-letter vitamin must survive the generic word filter.
    if(vitamins) return {x,n:Number(vitamins.some(vitamin=>title.includes(vitamin)))};
    if(report && meds.length) return {x,n:Number(meds.some(item=>title.includes(item.name.toLowerCase())))};
    return {x,n:words.filter(w=>title.includes(w)).length};
  }).filter(x=>x.n).sort((a,b)=>b.n-a.n);
  if (hits.length) return hits.slice(0,3).map(({x})=>`${x.title} · ${x.status} · ${x.source}, ${x.date}\n${x.finding}`).join("\n\n")+"\nThese are recorded statements only. Check disputed findings before using them.";
  if (report && meds.length) return "No matching report title. These are saved items only.\n"+meds.map(x=>x.name+" · "+x.status+" · "+x.note).join("\n");
  if (/food|meal|shop|grocer|cost|recipe/.test(q)) return "Open Groceries for your next seven days, price coverage and quick meal options. Keep your account’s meal targets.";
  if (/habit|routine|schedule/.test(q) && s.habits.length) return s.habits.join("\n");
  return "I couldn’t match that. Try a report title, a gene, “my supplements”, “today’s workout” or “how was my sleep?”";
}
