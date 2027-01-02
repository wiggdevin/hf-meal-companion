"use client";
import { accountFetch,accountJson,assertCurrent,type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/client-http";
import { snapshotSchema,type Snapshot } from "./schema";

export type RoutineRow={rev:number;snapshot:Snapshot|null};
export const ROUTINE_CHANGED="jados:routine-updated";
export const routineChanged = () => window.dispatchEvent(new (window.Event ?? Event)(ROUTINE_CHANGED));
const path="/api/health/routine";

export async function readRoutine(h:AccountHandle) {
  const res=await accountFetch(h,path,{cache:"no-store"});
  if(!res.ok)throw Error("Couldn’t load your routine.");
  const data=await accountJson<RoutineRow>(h,res);
  if(data.snapshot)snapshotSchema.parse(data.snapshot);
  return data;
}
export async function writeRoutine(h:AccountHandle,baseRev:number,snapshot:Snapshot|null) {
  assertCurrent(h);
  if(snapshot)snapshotSchema.parse(snapshot);
  const res=await accountFetch(h,path,jsonInit("POST",{baseRev,snapshot}));
  if(!res.ok)throw Error(res.status===409?"The routine changed elsewhere. Refresh before editing.":"Save not confirmed. Check your routine.");
  const row=await accountJson<RoutineRow>(h,res);
  assertCurrent(h);
  routineChanged();
  return row;
}
