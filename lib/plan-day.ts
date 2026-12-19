/** Pure day-type toggle choices, gating, and labels for the Today header. */
import type { DayType } from "./types";
export type DayTypeChoice = {
  kind: "type" | "clear"; id: "training" | "rest" | "clear";
  label: string; dayType: DayType | null; current: boolean; note: string;
};
export type ChoiceAction = "ignore" | "save" | "close";
export type DayTypeChoiceState = { saving: boolean; dayType: DayType; locked: boolean };
export type ChoiceGate = { saving: () => boolean; claim: () => void; release: () => void };
const TRAINING_LABEL = "Training day";
const REST_LABEL = "Rest day";
const CLEAR_LABEL = "Follow the schedule";
const TYPE_NOTE: Record<DayType, string> = {
  "training-10": "Usual slot times", "training-7-fasted": "Fasted 7am session",
  rest: "Slots and targets follow a rest day",
};
const SPOKEN_LABEL: Record<DayType, string> = {
  "training-10": "training day", "training-7-fasted": "fasted training day", rest: "rest day",
};
export const trainingDayTypeFor = (date: string): DayType => { void date; return "training-10"; };
export function dayTypeChoices(dayType: DayType, date: string, locked: boolean): DayTypeChoice[] {
  const training = dayType === "training-7-fasted" ? dayType : trainingDayTypeFor(date);
  return [
    { kind: "type", id: "training", label: TRAINING_LABEL, dayType: training, current: dayType !== "rest", note: TYPE_NOTE[training] },
    { kind: "type", id: "rest", label: REST_LABEL, dayType: "rest", current: dayType === "rest", note: TYPE_NOTE.rest },
    {
      kind: "clear", id: "clear", label: CLEAR_LABEL, dayType: null, current: false,
      note: locked ? "Puts this date back on the schedule" : "This date is on the schedule",
    },
  ];
}
export const dayTypeChoiceChanges = (choice: DayTypeChoice, dayType: DayType, locked: boolean): boolean =>
  choice.kind === "clear" ? locked : choice.dayType !== dayType;
export const nextChoiceAction = (state: DayTypeChoiceState, choice: DayTypeChoice): ChoiceAction =>
  state.saving ? "ignore" : dayTypeChoiceChanges(choice, state.dayType, state.locked) ? "save" : "close";
export function createChoiceGate(): ChoiceGate {
  let saving = false;
  return { saving: () => saving, claim: () => { saving = true; }, release: () => { saving = false; } };
}
export function dayTypeLabel(dayType: DayType, override: DayType | undefined): string {
  if (!override) {
    return dayType === "training-7-fasted" ? "Training \u00b7 fasted 7am" : dayType === "rest" ? REST_LABEL : TRAINING_LABEL;
  }
  return override === "rest" ? "Locked as a rest day" : "Locked as a training day";
}
export const dayTypeChipName = (dayType: DayType, locked: boolean): string =>
  `Day type: ${SPOKEN_LABEL[dayType]}, ${locked ? "locked" : "on the schedule"}. Change`;
export const dayTypeNowNote = (dayType: DayType, locked: boolean): string =>
  locked ? `${dayTypeLabel(dayType, dayType)} \u2014 calories follow.` : `${dayTypeLabel(dayType, undefined)} on the schedule`;
