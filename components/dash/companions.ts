/** Positions in Dash's 104-unit viewBox. Keep the eyes clear of hats, leaves and toppings. */
export const companions = {
  dash: { name: "Dash", x: 52, y: 54 },
  ice: { name: "Ice", x: 52, y: 60 },
  ghost: { name: "Ghost", x: 52, y: 52 },
  pea: { name: "Pea", x: 52, y: 56 },
  orange: { name: "Orange", x: 52, y: 57 },
  radish: { name: "Radish", x: 52, y: 61 },
  fennel: { name: "Fennel", x: 52, y: 63 },
  asparagus: { name: "Asparagus", x: 51, y: 60 },
  croissant: { name: "Croissant", x: 52, y: 62 },
  burger: { name: "Burger", x: 50, y: 49 },
  steak: { name: "Steak", x: 52, y: 56 },
  mince: { name: "Mince", x: 52, y: 52 },
} as const;
export type Companion = keyof typeof companions;
export const skins = Object.keys(companions) as Companion[];
export const looks = { c: "Wildtype", b: "Alloy", a: "Voltage" } as const;
export type Look = keyof typeof looks;

// Round 3, dash.js. A companion changes the body only. The eyes are the same at every scale.
export const expressions = {
  idle:   ["Idle", "M43 48v12M61 48v12"],
  listen: ["Listening", "M42 46v15M62 46v15"],
  look:   ["Looking", "M49 48v12M66 48v12"],
  think:  ["Thinking", "M39 44v6M57 44v6"],
  search: ["Researching", "M42 47v12M61 47v12"],
  act:    ["Acting", "M39 47l8 6-8 6M56 47l8 6-8 6"],
  done:   ["Done", "M36 56Q41 44 46 56M57 56Q62 44 67 56"],
  unsure: ["Unsure", "M39 50v9M60 44v15"],
  error:  ["Error", "M37 48l10 10m0-10-10 10m20-10 10 10m0-10L57 58"],
} as const;
export type Expression = keyof typeof expressions;
export const states = Object.keys(expressions) as Expression[];
