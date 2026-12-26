---
version: "alpha"
name: "JADOS Top Shelf"
description: "JADOS direction B. White sports-shop ground, every food shown as a cut-out product on a pale shelf, light oversized numerals, and one black capsule that holds whatever is live."
colors:
  primary: "#0B0B0C"
  secondary: "#F2F3F5"
  tertiary: "#FFC917"
  neutral: "#FFFFFF"
  background: "#FFFFFF"
  surface: "#F2F3F5"
  raised: "#FFFFFF"
  border: "#E1E3E6"
  text-primary: "#0B0B0C"
  text-muted: "#5D6066"
  on-primary: "#FFFFFF"
  on-primary-muted: "#A7AAB0"
  capsule: "#0B0B0C"
  track: "#333439"
  yellow: "#FFC917"
  ice: "#D3EAF4"
  protein: "#FFFFFF"
  carbs: "#FFC917"
  fat: "#8CCBE6"
  danger: "#B3261E"
typography:
  numeral-stage:
    fontFamily: "Hanken Grotesk"
    fontSize: "120px"
    fontWeight: 300
    lineHeight: "103px"
    letterSpacing: "-0.06em"
  numeral-lg:
    fontFamily: "Hanken Grotesk"
    fontSize: "64px"
    fontWeight: 300
    lineHeight: "61px"
    letterSpacing: "-0.05em"
  numeral-md:
    fontFamily: "Hanken Grotesk"
    fontSize: "28px"
    fontWeight: 500
    lineHeight: "29px"
    letterSpacing: "-0.03em"
  title-lg:
    fontFamily: "Hanken Grotesk"
    fontSize: "40px"
    fontWeight: 600
    lineHeight: "41px"
    letterSpacing: "-0.035em"
  title-md:
    fontFamily: "Hanken Grotesk"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: "24px"
    letterSpacing: "-0.02em"
  body-md:
    fontFamily: "Hanken Grotesk"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: "24px"
    letterSpacing: "0em"
  label-md:
    fontFamily: "Hanken Grotesk"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: "19px"
    letterSpacing: "-0.005em"
  caption:
    fontFamily: "Hanken Grotesk"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: "16px"
    letterSpacing: "0em"
rounded:
  sm: "12px"
  md: "20px"
  lg: "32px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  section: "40px"
components:
  page:
    backgroundColor: "{colors.neutral}"
    textColor: "{colors.text-primary}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: "56px"
  button-go:
    backgroundColor: "{colors.yellow}"
    textColor: "{colors.text-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: "56px"
  live-capsule:
    backgroundColor: "{colors.capsule}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.full}"
    height: "72px"
  capsule-hint:
    backgroundColor: "{colors.capsule}"
    textColor: "{colors.on-primary-muted}"
    typography: "{typography.label-md}"
  food-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
  tile-earned:
    backgroundColor: "{colors.tertiary}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "18px"
  tile-recovery:
    backgroundColor: "{colors.ice}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "18px"
  hint:
    backgroundColor: "{colors.background}"
    textColor: "{colors.text-muted}"
  error:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.danger}"
  chip:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.full}"
  macro-protein:
    backgroundColor: "{colors.protein}"
  macro-carbs:
    backgroundColor: "{colors.carbs}"
  macro-fat:
    backgroundColor: "{colors.fat}"
  rule:
    backgroundColor: "{colors.border}"
    height: "1px"
  track:
    backgroundColor: "{colors.track}"
    height: "10px"
---

# JADOS Top Shelf

Status: saved, not chosen. Floodlight (`../a/`) is the pick. This is not the app's contract. The contract is `DESIGN.md` at the repo root.

## Overview

A white sports shop. Foods are cut-out products on pale shelves, meals are photos, main figures are light and very large, and one black capsule holds whatever is live.

## Colors

White and pale grey carry the page. Yellow is the live action or a tile the person has earned, ice is water and rest. Macro colours appear only on black, because yellow on white is too faint.

## Typography

Hanken Grotesk throughout: weight 300 for large figures, 600 for titles and labels. SIL OFL, self-hosted.

## Layout

390 px first, 16 px gutters, 4 px rhythm. The capsule sits above the navigation.

## Elevation & Depth

Only food and the capsule cast a shadow. Everything else is flat.

## Shapes

Cards 20 px, tiles and modules 32 px, capsule and buttons fully round.

## Components

See `index.html`. Live capsule, food card, macro module, tiles and the portion picker carry the look.

## Do's and Don'ts

- Do keep one capsule on a screen.
- Do show calories where a price would be.
- Don't put macro colours on white.
- Don't use rings, dials or drawn illustrations.
- Don't put a ring or box on a focused text field.
