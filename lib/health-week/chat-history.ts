import {readAccountItem,writeAccountItem,removeAccountItem} from "@/lib/device/account-storage";
import {isCurrent,type AccountHandle} from "@/lib/device/account";
import type {Exchange} from "./dialogue";

export type SavedExchange=Exchange&{scope:string;date:string};
const key="routine-chat-v1";
export function readTurns(h:AccountHandle):SavedExchange[]{
  if(!isCurrent(h))return [];
  try{
    const raw:unknown=JSON.parse(readAccountItem(h,key)??"[]");
    if(!Array.isArray(raw))return [];
    return raw.slice(-24).filter(t=>t&&typeof t.question==="string"&&typeof t.reply==="string"&&typeof t.cloud==="boolean"&&
      typeof t.scope==="string"&&typeof t.date==="string"&&t.question.length<=900&&t.reply.length<=12000);
  }catch{return [];}
}
export function keepTurns(h:AccountHandle,turns:SavedExchange[]){
  if(!isCurrent(h))return false;
  if(!turns.length){removeAccountItem(h,key);return true;}
  return writeAccountItem(h,key,JSON.stringify(turns.slice(-24)));
}
