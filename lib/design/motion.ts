export const SPRINGS = {
  smooth: { type: "spring", visualDuration: 0.45, bounce: 0 },
  snappy: { type: "spring", visualDuration: 0.3, bounce: 0.15 },
  bouncy: { type: "spring", visualDuration: 0.5, bounce: 0.28 },
  gentle: { type: "spring", visualDuration: 0.55, bounce: 0.08 },
} as const;
export type SpringName = keyof typeof SPRINGS;
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const FADES = {
  quick: { duration: 0.15, ease: EASE_OUT },
  base: { duration: 0.25, ease: EASE_OUT },
} as const;
export const INSTANT = { duration: 0 } as const;
export const MORPH = {
  frame: SPRINGS.gentle,
  contentIn: { duration: 0.25, ease: EASE_OUT, delay: 0.15 },
  contentOut: { duration: 0.15, ease: EASE_OUT },
} as const;
export function spring(name: SpringName, reduce: boolean | null | undefined) {
  return reduce ? INSTANT : SPRINGS[name];
}
export function fade(name: keyof typeof FADES, reduce: boolean | null | undefined) {
  return reduce ? INSTANT : FADES[name];
}
export const SWAP = {
  hidden: { opacity: 0, filter: "blur(6px)", scale: 0.98 },
  shown: { opacity: 1, filter: "blur(0px)", scale: 1 },
} as const;
