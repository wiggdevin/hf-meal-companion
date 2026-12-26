// The one place each direction's values live. build.mjs turns them into CSS variables and
// into the DESIGN.md front matter, so the page and the contract cannot drift apart.
const pill = "9999px";
export const A = {
  key: "a",
  name: "Floodlight",
  description:
    "JADOS direction A. Black ground, one full-bleed photograph per screen, and one very large condensed number that fills with signal orange as the day, the set or the run is done.",
  colors: {
    primary: "#FF4D14", secondary: "#1D1D20", tertiary: "#FFB59B", neutral: "#0A0A0B",
    background: "#0A0A0B", surface: "#151517", raised: "#1D1D20", border: "#303035",
    "text-primary": "#FFFFFF", "text-muted": "#A9A9B0", "on-primary": "#0A0A0B",
    protein: "#FFFFFF", carbs: "#FFB59B", fat: "#85858E", danger: "#FF8A80", "on-light": "#0A0A0B",
  },
  fonts: { display: "Anybody", text: "Geist" },
  type: {
    "numeral-stage": ["display", 184, 800, 0.76, "-0.02em"],
    "numeral-lg": ["display", 64, 800, 0.9, "-0.01em"],
    "numeral-md": ["display", 28, 700, 1, "0em"],
    "title-lg": ["display", 40, 800, 0.95, "0em"],
    "title-md": ["display", 20, 700, 1.1, "0.01em"],
    "body-md": ["text", 16, 400, 1.5, "0em"],
    "label-md": ["text", 14, 500, 1.4, "0em"],
    "caption": ["text", 12, 500, 1.35, "0em"],
  },
  rounded: { sm: "8px", md: "14px", lg: "20px", full: pill },
};
export const B = {
  key: "b",
  name: "Top Shelf",
  description:
    "JADOS direction B. White sports-shop ground, every food shown as a cut-out product on a pale shelf, light oversized numerals, and one black capsule that holds whatever is live.",
  colors: {
    primary: "#0B0B0C", secondary: "#F2F3F5", tertiary: "#FFC917", neutral: "#FFFFFF",
    background: "#FFFFFF", surface: "#F2F3F5", raised: "#FFFFFF", border: "#E1E3E6",
    "text-primary": "#0B0B0C", "text-muted": "#5D6066", "on-primary": "#FFFFFF",
    "on-primary-muted": "#A7AAB0", capsule: "#0B0B0C", track: "#333439", yellow: "#FFC917", ice: "#D3EAF4",
    protein: "#FFFFFF", carbs: "#FFC917", fat: "#8CCBE6", danger: "#B3261E",
  },
  fonts: { display: "Hanken Grotesk", text: "Hanken Grotesk" },
  type: {
    "numeral-stage": ["display", 120, 300, 0.86, "-0.06em"],
    "numeral-lg": ["display", 64, 300, 0.95, "-0.05em"],
    "numeral-md": ["display", 28, 500, 1.05, "-0.03em"],
    "title-lg": ["display", 40, 600, 1.02, "-0.035em"],
    "title-md": ["display", 20, 600, 1.2, "-0.02em"],
    "body-md": ["text", 16, 400, 1.5, "0em"],
    "label-md": ["text", 14, 600, 1.35, "-0.005em"],
    "caption": ["text", 12, 500, 1.35, "0em"],
  },
  rounded: { sm: "12px", md: "20px", lg: "32px", full: pill },
};
