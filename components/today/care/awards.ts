import type { Cue } from "@/components/today/care/sound";

/** Server-earned award catalog; the client only presents it. `trigger` says what earns the award, in the words of the list. */
type Material = "stone" | "earth" | "grass" | "wood" | "metal" | "neon";
export type Scene = "token" | "flex" | "bat";
export type Award = { key: string; title: string; line: string; material: Material; scene: Scene; cue: Cue; trigger: string };

export const MATERIAL_ART: Record<Material, string> = {
  stone: "/pet/awards/award-stone.webp", earth: "/pet/awards/award-earth.webp", grass: "/pet/awards/award-grass.webp",
  wood: "/pet/awards/award-wood.webp", metal: "/pet/awards/award-metal.webp", neon: "/pet/awards/award-neon.webp",
};

const a = (key: string, title: string, line: string, material: Material, scene: Scene, cue: Cue, trigger: string): Award =>
  ({ key, title, line, material, scene, cue, trigger });

export const AWARDS: readonly Award[] = [
  a("first-meal", "First meal", "Your first meal is recorded.", "stone", "token", "tok", "The first meal you record."),
  a("first-complete-day", "A whole day", "Your first day marked complete.", "earth", "token", "chime", "The first day you mark complete."),
  a("full-week", "A full week", "A meal recorded on every day of a week.", "grass", "token", "chime",
    "A recorded meal on every day from Monday to Sunday."),
  a("seven-days", "Seven days together", "A week of days recorded with Sprout.", "wood", "bat", "clack", "Any seven days with a recorded meal."),
  a("thirty-days", "Thirty days together", "A month of days recorded with Sprout.", "wood", "token", "clack", "Any thirty days with a recorded meal."),
  a("goal-5", "Your goal, five times", "Your chosen goal, five times.", "stone", "token", "tok",
    "Any five days that reach your protein or water goal."),
  a("goal-20", "Your goal, twenty times", "Your chosen goal, twenty times.", "metal", "token", "shink",
    "Any twenty days that reach your protein or water goal."),
  a("protein-5", "Protein, five days", "Five protein-goal days recorded.", "grass", "token", "chime",
    "Any five days that reach your protein goal."),
  a("water-5", "Water, five days", "Five water-goal days recorded.", "neon", "token", "plink", "Any five days that reach your water goal."),
  a("workout-pair", "Two in a row", "Two workout days in a row.", "metal", "flex", "shink", "A workout on two days in a row."),
  a("workout-10", "Ten workouts", "Ten workout days recorded.", "metal", "token", "shink", "Any ten days with a workout."),
  a("first-note", "A note kept", "A note kept for later.", "wood", "token", "clack", "The first note you keep on a meal or a workout."),
  a("first-recipe", "First recipe", "Your first recipe is planned.", "wood", "token", "clack", "The first recipe you plan."),
  a("welcome-back", "Welcome back", "Good to see you.", "neon", "token", "chime", "The first meal you record after a week away."),
  a("weight-milestone", "Your milestone", "Your chosen weight milestone.", "earth", "token", "chime",
    "opt-in AND a loss goal: the trend stays 5 lb below the opt-in baseline across seven days with 3+ weigh-ins"),
];

/** Nothing gives the weight milestone: a prize for weight loss is the owner's decision. So no list names it. */
export const LISTED_AWARDS = AWARDS.filter((award) => award.key !== "weight-milestone");

export const awardByKey = (key: string): Award | undefined => AWARDS.find((award) => award.key === key);
