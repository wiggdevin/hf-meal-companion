/** Today header title and eyebrow for the viewed date. Pure. */
import { dayHeading } from "@/lib/today/calendar";

export function todayPageTitle(viewedDate: string, today: string): { title: string; eyebrow: string } {
  const heading = dayHeading(viewedDate, today);
  const title = viewedDate === today ? "Today" : new Date(`${viewedDate}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" });
  const relative = heading.title === "Yesterday" || heading.title === "Tomorrow";
  return { title, eyebrow: relative ? `${heading.title} · ${heading.short.slice(4)}` : heading.short };
}
