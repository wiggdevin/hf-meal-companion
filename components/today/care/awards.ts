import type { Cue } from "@/components/today/care/sound";

/** Server-earned award catalog; client only presents unlocked accolades. */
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
  a("first-meal", "First meal", "Your first meal is recorded.", "stone", "token", "tok", "the first retained meal"),
  a("first-complete-day", "A whole day", "You marked today complete.", "earth", "token", "chime", "the first explicit day-complete mark"),
  a("full-week", "Every day this week", "A meal recorded every day this week.", "grass", "token", "chime",
    "a retained meal on all seven dates of a completed local week"),
  a("seven-days", "Seven days together", "A week of days recorded with Sprout.", "wood", "bat", "clack", "seven distinct active dates"),
  a("thirty-days", "Thirty days together", "A month of days recorded with Sprout.", "wood", "token", "clack", "thirty distinct active dates"),
  a("goal-5", "Your goal, five times", "Your chosen goal, five times.", "stone", "token", "tok",
    "five dates that reached a protein or water goal (never a calorie goal)"),
  a("goal-20", "Your goal, twenty times", "Your chosen goal, twenty times.", "metal", "token", "shink",
    "twenty dates that reached a protein or water goal (never a calorie goal)"),
  a("protein-5", "Protein, five days", "Five protein-goal days recorded.", "grass", "token", "chime",
    "five known dates that reached the protein target"),
  a("water-5", "Water, five days", "Five water-goal days recorded.", "neon", "token", "plink", "five dates that reached the water goal"),
  a("workout-pair", "Two in a row", "Two workout days in a row.", "metal", "flex", "shink", "recorded workouts on two consecutive dates"),
  a("workout-10", "Ten workouts", "Ten workout days recorded.", "metal", "token", "shink", "ten dates with a recorded workout"),
  a("first-note", "A note kept", "A note kept for later.", "wood", "token", "clack", "the first saved note"),
  a("first-recipe", "First recipe", "Your first recipe is planned.", "wood", "token", "clack", "the first accepted recipe selection"),
  a("welcome-back", "Welcome back", "Good to see you.", "neon", "token", "chime",
    "activity after seven inactive dates, at most once a month"),
  a("weight-milestone", "Your milestone", "Your chosen weight milestone.", "earth", "token", "chime",
    "opt-in AND a loss goal: the trend stays 5 lb below the opt-in baseline across seven days with 3+ weigh-ins"),
];

export const awardByKey = (key: string): Award | undefined => AWARDS.find((award) => award.key === key);
