import type { RoutineSharing } from "@/lib/coach/types";

const fields=[
  ["training","Training week, today’s changes and recovery, including ring readings"],
  ["supplements","Supplement names, status, today’s check-offs and pickup list"],
  ["medicines","Active medicine names"],
  ["findings","Up to six relevant health findings and disputed report titles"],
] as const;
export default function RoutineControls({value,change,disabled}:{value:RoutineSharing;change:(s:RoutineSharing)=>void;disabled:boolean}){
  const n=fields.filter(([key])=>value[key]).length;
  return <details className="mx-auto w-full max-w-2xl max-h-[38dvh] overflow-y-auto text-caption text-charcoal">
    <summary className="min-h-11 cursor-pointer py-3 font-medium">Routine context · {n?n+" shared":"Off"}</summary>
    <p className="m-0 text-muted">Include selected details with new messages in this chat. Google or OpenRouter processes them. Replies stay in chat history. Turning sharing off stops new lookups. Start a new chat to leave earlier messages behind.</p>
    <fieldset className="m-0 border-0 p-0" disabled={disabled}>
      {fields.map(([key,label])=><label key={key} className="flex min-h-11 items-center gap-3 py-2">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={!!value[key]} onChange={e=>change({...value,[key]:e.target.checked})}/>{label}</label>)}
      {n>0&&<button type="button" className="min-h-11 underline" onClick={()=>change({})}>Stop sharing all</button>}
    </fieldset>
  </details>;
}
