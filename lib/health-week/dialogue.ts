import { effortOn } from "@/lib/health-week/temporary";
import { workoutOnDate } from "./workout-edits";
import { cardioPlan } from "@/lib/training/cardio-plan";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { answer, safetyReply } from "./answers";
import type { Snapshot } from "./schema";
import type { recoveryWeek } from "@/lib/health/recovery-week";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { onboardingSafetyCheck } from "@/lib/coach/onboarding-safety";

export type Mode = NonNullable<Snapshot["adjustment"]>["mode"];
export type Recovery = ReturnType<typeof recoveryWeek>;
export type Sessions = Parameters<typeof answer>[4];
export type Reply = { reply: string; proposal: Mode | "none" };
export type Exchange = Reply & { question: string; cloud: boolean };
export const options = { easy: "Take it easy", short: "Shorten the session", rest: "Rest today" };
export const modeToday = (s: Snapshot, today: string) =>
  effortOn(s,today) ?? "usual";

export const scheduled = workoutOnDate;

export function symptomStop(q: string) {
  const fixed=safetyReply(q);
  if (fixed && !fixed.startsWith("Ask your clinician")) return fixed;
  const check=onboardingSafetyCheck(q);
  if ((check.blocked&&(check.reason==="symptom"||check.reason==="emergency")) ||
      /\b(sore|woozy|aches?|aching|injur\w*|numb(?:ness)?|limp|unwell|hurts?|pain\w*|dizz\w*|tightness|symptoms?|sick|fever|nause\w*|vomit\w*|swollen|bleeding|wheezing|palpitations?)\b/i.test(q))
    return "Pause the workout and check with your clinician about symptoms. A recovery score cannot tell you whether exercise is safe.";
  return null;
}

export function caution(q: string, inventory=false) {
  // Generic list lookups with permission are conversational. Keep dose, symptom
  // and interaction checks on both sides of the network boundary.
  const lookup=/^(?:(?:show|list|read)(?: me)? (?:my |the )?|what (?:are my |are the |is (?:on )?my ))(?:saved |planned |active )?(?:medicines?|meds|medications?|supplements?)(?: list)?[?.!]*$/i;
  if(inventory && lookup.test(q.trim()))return null;
  return symptomStop(q) ?? safetyReply(q) ?? (onboardingSafetyCheck(q).blocked
    ? "Please check with your clinician or pharmacist about medicines, symptoms or medical restrictions." : null);
}

export const plain = (reply: string): Reply => ({ reply, proposal:"none" });

export function localTurn(question: string, last: Exchange | undefined, s: Snapshot, today: string, r: Recovery, sessions: Sessions, program?: ProgramDoc|null): Reply {
  const q=question.toLowerCase().replaceAll("’","'").trim().replace(/[?.!]+$/,"");
  const stop=symptomStop(q)??safetyReply(q)??(last&&symptomStop(last.question));
  if(stop) return plain(stop);
  const local=answer(question,s,today,r,sessions,program);
  const lookup=/^(my |show (me )?my |what (meds|medicines|supplements) am i taking|what am i taking)/.test(q);
  if(lookup && /meds|medicine|medication|supplement|taking/.test(q)) return plain(local);
  if(/\b(apoe|report|finding|result|gene|trait)s?\b/.test(q) && local.includes("recorded statements only")) return plain(local);
  const guard=caution(q);
  if (guard) return plain(guard);
  if(last && /^(why|why is that|what does that mean|tell me more|how come|why today)$/.test(q)) {
    if(last.reply.includes("disputed")) return plain("The source disagrees with itself. Check the original report with the issuer before using that finding. It does not change your routine.");
    if(last.proposal!=="none") return plain("That option reduces today’s workload only. Your original week stays in place. "+r.summary);
    if(/hrv|sleep|resting pulse|readiness/i.test(last.question))
      return plain("I compare HRV and resting pulse with the median of at least seven prior days from the same source in the last 28 days. Short sleep or low readiness can reduce the session even before then. "+r.summary);
    if(/sets|workout|weights/i.test(last.question))
      return plain("Your targets come from the current week and completed sets. Increases require two separate qualifying days at the top of the rep range and normal recovery. "+r.summary);
  }
  if (/^(what about |and )?tomorrow$/.test(q)) return plain(answer("tomorrow's workout",s,today,r,sessions,program));
  const day=scheduled(s,today,program);
  if(day && day.kind!=="rest" && !/tomorrow|next week|yesterday/.test(q)) {
    const proposal=/^(rest( today)?|skip today|i need a rest day|take today off)$/.test(q) ? "rest"
      : /^(short(er)?( workout)?|shorten (it|today|my workout)|i (only )?have \d+ (min|mins|minutes)( today)?|less time)$/.test(q) ? "short"
      : /^(easy|easier|(?:should i |can i )?take it easy(?: today)?|make (it|today|that|my workout) (easier|lighter)|go lighter|i slept (badly|poorly)|i('m| am) (tired|exhausted)( today)?)$/.test(q) ? "easy" : null;
    if(proposal) return {proposal,reply:"I can make today lighter without changing the rest of your week. Check the proposed change before saving."};
  }
  return plain(local);
}

// Only explicitly enabled context crosses the network. Exclude identifiers, file contents,
// provider IDs, medicine inventory, family history, free-text day notes and daily checklists.
export function routineContext(s: Snapshot, today: string, r: Recovery, sessions: Sessions, program?: ProgramDoc|null) {
  const days=Array.from({length:7},(_,i)=>{
    const date=shiftCalendarDay(today,i), d=scheduled(s,date,program);
    if(!d) return {date,kind:"unknown"};
    const cardio=!i && d.kind==="cardio"?cardioPlan(d.minutes,r.status,modeToday(s,today)):null;
    return {date,kind:d.kind,name:d.name,minutes:cardio?.minutes??d.minutes,exercises:d.exercises.map(e=>e.name)};
  });
  const current=scheduled(s,today,program);
  const target=answer("Today's workout",s,today,r,sessions,program).split("\n").filter(line=>
    current?.exercises.some(e=>line.startsWith(e.name+" · ")));
  const {sleep, readiness, hrv, rhr, steps, active, priorSleep, priorSteps, priorActive, status,summary}=r;
  const reading=({value,baseline,count}:Recovery["hrv"])=>({value,baseline,count});
  const mode=modeToday(s,today);
  if(mode==="rest") days[0]={date:today,kind:"rest"};
  else if(current?.kind==="cardio") target.push(cardioPlan(current.minutes,r.status,mode).text);
  return {today,mode,days,target,signals:{detail:r.detail,sleep,readiness,hrv:reading(hrv),pulse:reading(rhr),steps,active,
    priorSleep,priorSteps,priorActive,status,summary:mode==="usual"||status!=="normal"?summary:"Keep today’s lighter plan."}};
}
