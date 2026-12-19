/** Fixed vocabularies for the food universe: 12 cuisines, tiers, pairing groups, and sensory tags. */
import type { Cuisine as PairingGroup } from "@/lib/meals/data/cuisine";

export const CUISINES = [
  "american", "latin_american", "italian", "mediterranean", "south_asian", "chinese", "japanese",
  "korean", "southeast_asian", "caribbean", "african", "european_other",
] as const;
export type CuisineKey = (typeof CUISINES)[number];

export const CUISINE_LABELS: Readonly<Record<CuisineKey, string>> = {
  american: "American", latin_american: "Mexican and Latin American", italian: "Italian",
  mediterranean: "Mediterranean and Middle Eastern", south_asian: "Indian and South Asian",
  chinese: "Chinese", japanese: "Japanese", korean: "Korean", southeast_asian: "Southeast Asian",
  caribbean: "Caribbean", african: "African", european_other: "European (other)",
};
export const CUISINE_PAIRING_GROUP: Readonly<Record<CuisineKey, PairingGroup>> = {
  american: "north-american-european", latin_american: "latin-american", italian: "mediterranean",
  mediterranean: "mediterranean", south_asian: "south-asian", chinese: "east-asian",
  japanese: "east-asian", korean: "east-asian", southeast_asian: "east-asian",
  caribbean: "latin-american", african: "global", european_other: "north-american-european",
};

export const TIERS = ["core", "common", "occasional"] as const;
export type Tier = (typeof TIERS)[number];
export const SENSORY_TAGS = [
  "soft", "slimy", "spicy_hot", "strong_fish", "bitter", "crunchy", "chewy", "pungent", "sour",
  "creamy", "gamey", "organ_meat",
] as const;
export type SensoryTag = (typeof SENSORY_TAGS)[number];
