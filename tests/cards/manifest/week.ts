import { card as c, type CardManifestEntry } from "../manifest";
const R = "tests/cards/week.test.tsx";
export const WEEK_CARDS: CardManifestEntry[] = [
  c("components/week/WeekGrid.tsx", "WeekGrid", R, "all done", "partially done", "missed", "not due yet"),
  c("app/week/page.tsx", "Week stat cards", R, "nothing logged", "partly logged", "populated"),
];
