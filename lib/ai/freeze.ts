/** Deep-freeze an object graph, skipping TypedArray views and unread getters. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !ArrayBuffer.isView(value) && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) {
      if (Object.getOwnPropertyDescriptor(value, key)?.get) continue;
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}
