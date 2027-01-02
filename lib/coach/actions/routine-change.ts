import {shiftCalendarDay} from "@/lib/today/calendar";
import {z} from "zod";
import {CARDS} from "./cards";
import {groundedBaseSchema,type GroundedBase} from "./fields";
import type {ActionSpec} from "./spec";
import {act,clarify} from "./ground-kit";
import {describeRoutineChange,isSupplementStep,periodStep,ROUTINE_PERIODS} from "./shared";
import type {RoutineUndo} from "../routine-receipt";

export {ROUTINE_PERIODS as periods,periodStep,isSupplementStep,describeRoutineChange as describeChange};
const step=z.enum(["away","light","break","easy","short","rest","usual","target","duration","swap","move","taken","untaken","active","stopped","planned","pickup","remove_pickup"]);
const name=z.string().trim().min(1).max(100);
const fields={kind:z.literal("routine_change"),date:z.iso.date(),step,name:name.optional(),title:name.optional(),
  through:z.iso.date().optional(),firstCount:z.int().min(1).max(240).optional(),secondCount:z.int().min(1).max(50).optional(),
  keepMeals:z.literal(true).optional()};
const input=z.object(fields);
type Input=z.infer<typeof input>;
type Types={kind:"routine_change";input:Input;action:GroundedBase&Input&{issued:string;expected:string;expectedState?:string;name:string};token:RoutineUndo};
export const routineChange:ActionSpec<Types>={
  kind:"routine_change",input,
  wire:{named:["date","name","title","through"],strings:["step"],numbers:["firstCount","secondCount"],
    fields:{step,firstCount:z.number(),secondCount:z.number()}},
  replay:z.object({...fields,name,...groundedBaseSchema,issued:z.iso.date(),expected:z.string().min(1).max(140),expectedState:z.string().min(1).max(80).optional()}),
  ground:async(a,{ports})=>{
    const data=ports.routine,issued=ports.training?.today;
    if(!issued||!data)return clarify("Enable the matching Routine context in this chat before requesting a change.");
    let expected="",expectedState:string|undefined;
    if(isSupplementStep(a.step)){
      const matches=data.supplements?.filter(x=>x.name.toLowerCase()===a.name?.trim().toLowerCase());
      if(!matches||matches.length!==1||a.date!==issued)return clarify("Share your supplements and choose one saved name for today. I cannot edit medicines.");
      const item=matches[0] as {name:string;status:string;pickup?:boolean;checked?:boolean;taken?:string[]};
      if((a.step==="taken"&&item.status!=="active")||(a.step==="pickup"&&item.status==="stopped"))return clarify("Only active supplements can be checked off. Stopped items stay off the pickup list.");
      expected=item.status;
      if(typeof item.pickup==="boolean"){
        const checked=typeof item.checked==="boolean"?item.checked:Boolean(item.taken?.includes(a.date));
        expectedState=`${item.status}:${item.pickup?1:0}:${checked?1:0}`;
      }
      a={kind:a.kind,step:a.step,name:item.name,date:a.date};
    }else if(periodStep(a.step)){
      if(!data.schedule?.some(d=>d.kind==="lift"||d.kind==="cardio")||a.date!==issued||!a.firstCount||a.firstCount>28)
        return clarify("Share a scheduled week and choose 1–28 days starting today.");
      const through=shiftCalendarDay(issued,a.firstCount-1);
      if(a.through && a.through!==through)return clarify("Please check the end date.");
      expected="temporary";
      a={kind:a.kind,step:a.step,date:issued,through,firstCount:a.firstCount};
    }else{
      const day=data.schedule?.find(d=>d.date===a.date);
      if(!day?.name||day.kind==="rest"||day.kind==="unknown")return clarify("Share your training week and choose a scheduled workout.");
      if(["easy","short","rest","usual"].includes(a.step)&&a.date!==issued)return clarify("That effort change only applies to today.");
      if((a.step==="target"&&(!a.name||(!a.firstCount&&!a.secondCount)))||(a.step==="swap"&&(!a.name||!a.title))||
        (a.step==="move"&&!a.through)||(a.step==="duration"&&!a.firstCount))return clarify("Which exercise, target or date should I use?");
      expected=day.name;
      if(["easy","short","rest","usual"].includes(a.step)&&typeof data.adjustment==="string")expectedState=data.adjustment;
    }
    return act(actionId=>({...a,name:a.name||expected,issued,expected,...(expectedState?{expectedState}:{}),actionId,flagged:[]}));
  },
  history:()=>" routine change",card:CARDS.routine_change,
};
