import type { MascotPose } from "@/components/today/island/mascots";
import { APP_NAME, ASSISTANT_NAME } from "@/lib/brand";

export type TourIconName = "check" | "checked" | "swap" | "expand" | "heart" | "hearted";
export type TourDemoKind = "meet" | "glance" | "taps" | "gestures" | "coach";
type TourPoint = string | { icon: TourIconName; text: string };
type TourStep = { id: TourDemoKind; title: string; lead: string; points: TourPoint[]; pose: MascotPose };

export const TOUR_STEPS: readonly TourStep[] = [
  { id: "meet", title: `Meet ${APP_NAME}`, lead: `${APP_NAME} tells you what to eat and when.`, pose: "wave",
    points: ["Meals come from your own foods and targets.", "Tick each one off as you eat it."] },
  { id: "glance", title: "Your meal card", lead: "Each card shows one meal.", pose: "pointing",
    points: ["The chip says Next, Now or Eaten.", { icon: "heart", text: "Tap the heart to save this meal and favor its foods." }] },
  { id: "taps", title: "Change a meal", lead: "Each icon does one thing.", pose: "pointing",
    points: [
      { icon: "check", text: "Mark eaten. Tap again to undo." },
      { icon: "swap", text: "Swap for another meal." },
      { icon: "expand", text: "Expand to change portions and foods." },
      "Daily share: how much of today's calories and macros this meal covers.",
    ] },
  { id: "gestures", title: "Shortcuts", lead: "Quicker ways to do the same.", pose: "joyful",
    points: ["Swipe right: swap.", "Swipe left: Clear, then Delete.", "Hold and drag: move it in 15-minute steps."] },
  { id: "coach", title: `Ask ${ASSISTANT_NAME} anything`, lead: `Type or talk to ${ASSISTANT_NAME} to change anything.`, pose: "listening",
    points: ["“Move lunch to 1 PM.”", `An empty slot offers Plan with ${ASSISTANT_NAME} and Log what you ate.`] },
];
