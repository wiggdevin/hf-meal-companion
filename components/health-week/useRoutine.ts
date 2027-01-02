"use client";
import {useEffect,useState} from "react";
import {isCurrent,onAccountGone,onAccountReady,type AccountHandle} from "@/lib/device/account";
import {readRoutine,ROUTINE_CHANGED,writeRoutine,type RoutineRow} from "@/lib/health-week/client";
import {replaceItem,stepItem,type SupplementStep} from "@/lib/health-week/supplements";

export function useRoutine() {
  const [row,set]=useState<(RoutineRow&{h:AccountHandle})|null>(null);
  const [error,warn]=useState(""),[busy,wait]=useState(false);
  useEffect(()=>{
    let pass=0, owner:AccountHandle|null=null;
    const refresh=()=>{
      const id=++pass,h=owner;
      if(!h||!isCurrent(h))return;
      void readRoutine(h).then(data=>{
        if(pass===id&&isCurrent(h)){set({...data,h});warn("");}
      }).catch(()=>{if(pass===id&&isCurrent(h)){set(null);warn("Connect to check your saved routine.");}});
    };
    const enter=onAccountReady(h=>{owner=h;refresh();});
    const exit=onAccountGone(()=>{pass++;owner=null;set(null);warn("");wait(false);});
    const visible=()=>{if(document.visibilityState==="visible")refresh();};
    window.addEventListener(ROUTINE_CHANGED,refresh);
    window.addEventListener("focus",refresh);
    document.addEventListener("visibilitychange",visible);
    return ()=>{pass++;enter();exit();window.removeEventListener(ROUTINE_CHANGED,refresh);
      window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",visible);};
  },[]);
  async function change(index:number,step:SupplementStep,date:string) {
    if(!row?.snapshot||busy||!isCurrent(row.h))return;
    wait(true);
    try{
      const s=row.snapshot;
      const saved=await writeRoutine(row.h,row.rev,replaceItem(s,index,stepItem(s.items[index],step,date)));
      if(isCurrent(row.h)){set({...saved,h:row.h});warn("");}
    }catch(e){if(isCurrent(row.h))warn(e instanceof Error?e.message:"Refresh to check your routine.");}
    finally{if(isCurrent(row.h))wait(false);}
  }
  return {s:row&&isCurrent(row.h)?row.snapshot:null,error,busy,change};
}
