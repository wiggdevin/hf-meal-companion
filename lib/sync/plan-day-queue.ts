const pendingDates = new Map<string, Promise<void>>();

export const resetPlanDayQueue = (): void => { pendingDates.clear(); };
export const __pendingDateCount = (): number => pendingDates.size;

/** Serialize local writers and remote projections per date; failures release the next caller. */
export function serializePlanDay<T>(date: string, work: () => Promise<T>): Promise<T> {
  const result = (pendingDates.get(date) ?? Promise.resolve()).then(work);
  const settled = result.then(() => {}, () => {});
  pendingDates.set(date, settled);
  void settled.then(() => { if (pendingDates.get(date) === settled) pendingDates.delete(date); });
  return result;
}
