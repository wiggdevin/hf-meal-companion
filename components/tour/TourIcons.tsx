export type TourIconName = "check" | "checked" | "swap" | "expand" | "heart" | "hearted";

const HEART = "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z";

export function TourIcon({ name, size = 18 }: { name: TourIconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "check" && <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.7L16 9.5" /></>}
    {name === "checked" && <><circle cx="12" cy="12" r="9" fill="currentColor" />
      <path d="m8 12.5 2.8 2.7L16 9.5" stroke="var(--color-on-primary)" strokeWidth={2.25} /></>}
    {name === "swap" && <path d="M4 8h13m-4-4 4 4-4 4M20 16H7m4-4-4 4 4 4" />}
    {name === "expand" && <path d="m6 9 6 6 6-6" />}
    {(name === "heart" || name === "hearted") && <path d={HEART} fill={name === "hearted" ? "currentColor" : "none"} />}
  </svg>;
}
