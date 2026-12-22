"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { coachRoom, type CoachRoom, type RoomView } from "@/lib/training/coach-room";

/** The coach's voice room of this account. Re-renders as a note plays, so use it only in the small parts that show that. */
export function useCoachRoom(h: AccountHandle): { room: CoachRoom; view: RoomView } {
  const [room] = useState(() => coachRoom(h));
  const view = useSyncExternalStore(room.subscribe, room.snapshot, room.snapshot);
  useEffect(() => { void room.refresh(); }, [room]);
  return { room, view };
}
