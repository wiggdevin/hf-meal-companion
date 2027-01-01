import { MEDICINE_EMERGENCY_REPLY } from "@/lib/coach/medicine-emergency";
import { asksMedicineEmergency } from "@/lib/coach/onboarding-safety";
import type { recoveryWeek } from "@/lib/health/recovery-week";
import { shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { habitIdeas } from "./habits";
import type { Snapshot } from "./schema";

export function answer(input:string,s:Snapshot,today:string,r:ReturnType<typeof recoveryWeek>):string {
  const q = input.toLowerCase().replaceAll("’","'").replace(/\s+/g," ").trim();
  if (asksMedicineEmergency(q) || /overdose|took too (many|much)|double dose/.test(q)) return MEDICINE_EMERGENCY_REPLY;
  if ((/chest/.test(q)&&/pain|pressure|tight|hurt|ache|discomfort|heavy|burn|crush/.test(q)) ||
      /faint|pass(ed|ing)? out|black(ed|ing)? out|breathless|short(ness)? of breath|struggl.*breath|breath.*(hard|difficult)|can.{0,12}breath|trouble breathing|difficulty breathing/.test(q))
    return "Stop exercising. If this is happening now, call local emergency services immediately.";
  if (/dizz|lightheaded|light-headed|feel faint|swollen|swelling|palpitation/.test(q))
    return "Pause training and contact your clinician. Seek urgent help for fainting, severe symptoms, chest pressure or trouble breathing.";
  if (/should i (take|start|stop|use|combine)|can i (take|combine|mix)|side effect|contraindic|safe|medical|missed my|dose|dosage|interact|safe (for|with|to)|diagnos|prescri|treat|stop taking|how much .*take|start taking|increase my med/.test(q))
    return "Ask your clinician or pharmacist before changing medicine or starting a supplement. A report cannot establish a diagnosis, safe dose or interaction.";
  // A lookup is not exercise clearance. Never infer readiness from descriptions of symptoms.
  if (/hurt|pain|symptom|unwell|sick|fever|injur|pressure|nause|weak|fatigue|illness|bleed|cramp/.test(q) && /workout|train|exercis|lift|run|today/.test(q))
    return "Hold off on training and check with your clinician about symptoms. A daily score cannot clear you for exercise.";
  if (/^(what should i focus on|what can i improve|habit ideas|optimi[zs]e my routine)\??$/.test(q))
    return [r.summary,...habitIdeas(s).slice(0,3).map(x=>x.title+" · "+x.habit)].join("\n");
  const meds=s.items.filter(x=>q.includes(x.name.toLowerCase()));
  if (meds.length || /supplement|medicine|medication|regimen|taking|my meds/.test(q))
    return (meds.length?meds:s.items).map(x=>`${x.name} · ${x.status} · ${x.date}. ${x.note}`).join("\n") || "No items on file.";
  const index=WEEKDAYS.findIndex(w=>q.includes(w.toLowerCase()));
  const day=s.days.find(d=>d.weekday===(index<0?weekdayIndex(today):index));
  const lookup=q.replace(/[?.!]$/,"").replace(/^(what is |what's |show (me )?|what are |tell me )/,"").replace(/^my /,"");
  const dayName=index<0?"today":WEEKDAYS[index].toLowerCase();
  const clearPlan=["workout","plan","exercises","training","sets","reps","routine","session"];
  if (lookup===dayName || clearPlan.some(t=>[t,dayName+"'s "+t,dayName+" "+t,t+" today",t+" on "+dayName,t+" for "+dayName].includes(lookup))) {
    if(today<s.start||today>=shiftCalendarDay(s.start,28))return "No active four-week block. Check the dates under Training.";
    if(!day) return "No session saved for that day. "+r.summary;
    return [day.name,day.note,day.exercises.map(e=>e.name).join(", "), "See Training for the set targets.", "Today only · "+r.summary].filter(Boolean).join("\n");
  }
  const words=q.split(/[^a-z0-9]+/).filter(w=>w.length>2 && !/^(the|what|does|say|about|for|are|and|can|how|you|tell|with|have|did|show|result|results|report|mean|gene|genetic|genes|risk|your|findings|anything|test)$/.test(w));
  const hits=s.records.map(x=>({x,n:words.filter(w=>x.title.toLowerCase().includes(w)).length})).filter(x=>x.n).sort((a,b)=>b.n-a.n);
  if (/^(how (was|is|did i) |what is |what was |show me |what.s )?(my )?(hrv|recovery|readiness|pulse|heart rate|sleep)( score)?( today| last night)?[?.!]?$/i.test(q))
    return [r.summary,`Sleep ${r.sleep??"—"} min · Readiness ${r.readiness??"—"} · HRV ${r.hrv.value??"—"} ms (usual ${r.hrv.baseline??"unknown"}) · Resting pulse ${r.rhr.value??"—"} bpm.`].join("\n");
  if (hits.length) return hits.slice(0,3).map(({x})=>`${x.title} · ${x.status} · ${x.source}, ${x.date}\n${x.finding}`).join("\n\n")+"\nThese are recorded statements only. Check disputed findings before using them.";
  if (/food|meal|shop|grocer|cost|recipe/.test(q)) return "Open Groceries for your next seven days, price coverage and quick meal options. Keep your account’s meal targets.";
  if (/habit|routine|schedule/.test(q) && s.habits.length) return s.habits.join("\n");
  return "I couldn’t match that. Try a report title, a gene, “my supplements”, “today’s workout” or “how was my sleep?”";
}
