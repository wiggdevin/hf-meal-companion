"use client";
import { useCallback, useSyncExternalStore } from "react";

const flights = new Set<string>();
const outcomes = new Map<string, unknown>();
const listeners = new Set<() => void>();
const emit = () => { for (const fn of listeners) fn(); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export const flightOutcome = <T,>(key: string): T | undefined => outcomes.get(key) as T | undefined;
export const setFlightOutcome = (key: string, value: unknown): void => { outcomes.set(key, value); emit(); };
export const clearFlightOutcome = (key: string): void => { outcomes.delete(key); };
export const clearFlightOutcomesUnder = (prefix: string): void => { for (const key of outcomes.keys()) if (key.startsWith(prefix)) outcomes.delete(key); };
export const flyingUnder = (prefix: string): boolean => { for (const key of flights) if (key.startsWith(prefix)) return true; return false; };
export const resetFlightsForTests = (): void => { flights.clear(); outcomes.clear(); emit(); };

export function fly<T>(key: string, work: () => Promise<T>): Promise<T> | null {
  if (flights.has(key)) return null;
  flights.add(key); emit();
  return (async () => { try { return await work(); } finally { flights.delete(key); emit(); } })();
}

export function useFlying(prefix: string | null): boolean {
  const read = useCallback(() => prefix !== null && flyingUnder(prefix), [prefix]);
  return useSyncExternalStore(subscribe, read, () => false);
}
