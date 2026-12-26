/** What the coach's model is told about the calendar of this person. Until the app can connect one, nothing at all. */
import type { CoachTool } from "@/lib/coach/registry";

export type CalendarState = "off" | "none" | "lost" | "connected" | "unread";
export const calendarState = (s: { configured: boolean; connected: boolean; lost: boolean }): CalendarState =>
  !s.configured ? "off" : !s.connected ? "none" : s.lost ? "lost" : "connected";

/** The model gets the tool only when it can answer: a question without a calendar costs the person seconds. */
export const toolsFor = (registry: readonly CoachTool[], calendar: CalendarState): readonly CoachTool[] =>
  calendar === "connected" ? registry : registry.filter((tool) => tool.name !== "get_busy_times");

export function calendarGuidance(calendar: CalendarState): string[] {
  if (calendar === "off") return [];
  if (calendar === "unread") return ["THEIR CALENDAR: you cannot see it right now. Never guess when they are busy or free. When they ask, say that you could not read their calendar just now."];
  if (calendar !== "connected") return [`THEIR CALENDAR: ${calendar === "lost" ? "Google ended the connection" : "not connected"}, so you cannot see it.\n`
    + `- Never guess when they are busy or free. Only when they ask about their calendar or their free time, say that they can connect Google Calendar${calendar === "lost" ? " again" : ""} in Settings.`];
  return [[
    "THEIR CALENDAR: connected. get_busy_times shows when they are busy, and never with what, where or with whom.",
    "- Call it before you choose a time or a day for a meal, cooking or a workout, before you plan one or more days,",
    "  and when they ask if they have time. One call holds up to 14 days. Do not call it for anything else.",
    "- Put meals and training next to the busy times, with time to get there, and say in a few words what you planned",
    "  around: \"after 18:30, when your calendar is free\". What they tell you themselves comes before the calendar.",
    "- It holds only what they put in it, so \"free\" means that nothing is in it. Never guess what a busy time is.",
    "- You cannot put anything in their calendar, change it or move it. Never say that you did. calendar_card gives them a card that adds it with a tap.",
  ].join("\n")];
}
