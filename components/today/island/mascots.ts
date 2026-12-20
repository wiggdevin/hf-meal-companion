import type { PetMood } from "@/lib/today/pet-mood";

/** Companion catalog; keys mirror lib/profile/mascot.ts. */
export type MascotPose = PetMood | "droopy" | "wave" | "listening" | "thinking" | "pointing";
export type MascotKey = "sprout" | "blueberry" | "mushroom" | "peapod";
export type Mascot = { key: MascotKey; name: string; line: string; art: Record<MascotPose, string> };

const POSES: MascotPose[] = ["content", "joyful", "sleepy", "droopy", "wave", "listening", "thinking", "pointing"];
const artFor = (folder: string) =>
  Object.fromEntries(POSES.map((p) => [p, `/pet/mascots/${folder}/${p}.webp`])) as Record<MascotPose, string>;

export const MASCOTS: Record<MascotKey, Mascot> = {
  sprout: { key: "sprout", name: "Sprout", line: "A little pear with a leafy sprout.",
    art: Object.fromEntries(POSES.map((p) => [p, `/pet/hero/sprout-${p}.webp`])) as Record<MascotPose, string> },
  blueberry: { key: "blueberry", name: "Blu", line: "A round blueberry with rosy cheeks.", art: artFor("blueberry") },
  mushroom: { key: "mushroom", name: "Button", line: "A cosy mushroom under a speckled cap.", art: artFor("mushroom") },
  peapod: { key: "peapod", name: "Pod", line: "Three peas, one pod, one mood.", art: artFor("peapod") },
};
export const MASCOT_KEYS = Object.keys(MASCOTS) as MascotKey[];
export const mascotOf = (value: string | null | undefined): Mascot =>
  MASCOTS[(MASCOT_KEYS as string[]).includes(value ?? "") ? (value as MascotKey) : "sprout"];

export const SCENE_POSES = ["annoyed", "cast", "catch", "dance-1", "dance-2", "doze", "fishing", "lookback",
  "rockthrow-release", "rockthrow-windup", "stick-1", "stick-2", "sulk", "swim", "tummy-round", "tummy-suck",
  "workout-flex", "workout-lift", "massage-1", "massage-2", "bucket-hold", "bucket-pour",
  "award-workout-flex", "award-workout-lift"] as const;
export type ScenePose = (typeof SCENE_POSES)[number];

export const sceneArt = (mascot: MascotKey, pose: ScenePose): string => {
  if (mascot !== "sprout") return `/pet/mascots/${mascot}/scene/${pose}.webp`;
  if (pose.startsWith("massage-")) return `/pet/care/${pose}.webp`;
  if (pose.startsWith("bucket-")) return `/pet/water/sprout-${pose}.webp`;
  if (pose.startsWith("award-")) return `/pet/awards/sprout-${pose.slice(6)}.webp`;
  return `/pet/scene/sprout-${pose}.webp`;
};

export const named = (text: string, mascot: MascotKey): string =>
  mascot === "sprout" ? text : text.replace(/\bSprout\b/g, MASCOTS[mascot].name);
