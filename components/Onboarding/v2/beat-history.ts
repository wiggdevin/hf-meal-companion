export function backTarget<Beat extends string>(
  history: readonly Beat[], current: Beat, order: readonly Beat[], never: readonly Beat[] = [],
): { target: Beat; rest: Beat[] } | null {
  const rest = [...history];
  while (rest.length > 0) {
    const beat = rest.pop()!;
    if (beat !== current && !never.includes(beat)) return { target: beat, rest };
  }
  for (let i = order.indexOf(current) - 1; i >= 0; i -= 1) {
    if (!never.includes(order[i])) return { target: order[i], rest: [] };
  }
  return null;
}
