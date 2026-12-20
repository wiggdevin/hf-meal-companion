export type Section = "today" | "body" | "foods" | "coach" | "settings";
const ROOTS: ReadonlyArray<[prefix: string, section: Section]> = [
  ["/train", "body"],
  ["/body", "body"],
  ["/shop", "foods"],
  ["/foods", "foods"],
  ["/recipes", "foods"],
  ["/scan", "foods"],
  ["/coach", "coach"],
  ["/settings", "settings"],
  ["/week", "today"],
  ["/onboarding", "settings"],
];
export function sectionFor(pathname: string): Section {
  for (const [prefix, section] of ROOTS) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return section;
  }
  return "today";
}
