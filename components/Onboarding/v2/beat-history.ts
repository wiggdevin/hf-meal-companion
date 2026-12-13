/**
 * Lane 2 (onboarding delight, B8): where the chat flow's Back goes. The last beat shown before this
 * one, so a skipped beat is never reopened; for a beat a resumed draft opened (no history yet), the
 * beat before it in the flow's own order. Never the under-18 stop, which is an exit, not a step.
 */
export function backTarget<Beat extends string>(
  history: readonly Beat[], current: Beat, order: readonly Beat[], never: readonly Beat[] = [],
): { target: Beat; rest: Beat[] } | null {
  const rest = [...history];
  while (rest.length > 0) {
    const beat = rest.pop()!;
    if (beat !== current && !never.includes(beat)) return { target: beat, rest };
  }
  for (let index = order.indexOf(current) - 1; index >= 0; index -= 1) {
    if (!never.includes(order[index])) return { target: order[index], rest: [] };
  }
  return null;
}
