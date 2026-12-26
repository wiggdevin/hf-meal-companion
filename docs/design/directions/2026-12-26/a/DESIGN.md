---
version: "alpha"
name: "JADOS Floodlight"
description: "JADOS direction A. Black ground, one full-bleed photograph per screen, and one very large condensed number that fills with signal orange as the day, the set or the run is done."
colors:
  primary: "#FF4D14"
  secondary: "#1D1D20"
  tertiary: "#FFB59B"
  neutral: "#0A0A0B"
  background: "#0A0A0B"
  surface: "#151517"
  raised: "#1D1D20"
  border: "#303035"
  text-primary: "#FFFFFF"
  text-muted: "#A9A9B0"
  on-primary: "#0A0A0B"
  protein: "#FFFFFF"
  carbs: "#FFB59B"
  fat: "#85858E"
  danger: "#FF8A80"
  on-light: "#0A0A0B"
typography:
  numeral-stage:
    fontFamily: "Anybody"
    fontSize: "184px"
    fontWeight: 800
    lineHeight: "140px"
    letterSpacing: "-0.02em"
  numeral-lg:
    fontFamily: "Anybody"
    fontSize: "64px"
    fontWeight: 800
    lineHeight: "58px"
    letterSpacing: "-0.01em"
  numeral-md:
    fontFamily: "Anybody"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: "28px"
    letterSpacing: "0em"
  title-lg:
    fontFamily: "Anybody"
    fontSize: "40px"
    fontWeight: 800
    lineHeight: "38px"
    letterSpacing: "0em"
  title-md:
    fontFamily: "Anybody"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: "22px"
    letterSpacing: "0.01em"
  body-md:
    fontFamily: "Geist"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: "24px"
    letterSpacing: "0em"
  label-md:
    fontFamily: "Geist"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: "20px"
    letterSpacing: "0em"
  caption:
    fontFamily: "Geist"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: "16px"
    letterSpacing: "0em"
rounded:
  sm: "8px"
  md: "14px"
  lg: "20px"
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
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.text-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: "56px"
  button-done:
    backgroundColor: "{colors.text-primary}"
    textColor: "{colors.on-light}"
    rounded: "{rounded.full}"
    height: "56px"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "20px"
  stepper:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    height: "64px"
  tag-now:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.sm}"
    padding: "6px 10px"
  hint:
    backgroundColor: "{colors.background}"
    textColor: "{colors.text-muted}"
    typography: "{typography.label-md}"
  error:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.danger}"
    rounded: "{rounded.lg}"
  macro-protein:
    backgroundColor: "{colors.protein}"
  macro-carbs:
    backgroundColor: "{colors.carbs}"
  macro-fat:
    backgroundColor: "{colors.fat}"
  rule:
    backgroundColor: "{colors.border}"
    height: "1px"
---

# JADOS Floodlight

Status: a proposed direction, not the app's contract. The contract is `DESIGN.md` at the repo root.

## Overview

Black ground, one full-bleed photograph per screen, one very large condensed figure, one orange action. The figure is the gauge: orange fills it from the bottom as the job gets done.

## Colors

Signal orange is the only hot colour and always carries black text; white on orange fails 4.5:1. Protein is white, carbs peach, fat grey, always in that order and always labelled.

## Typography

Anybody at condensed widths (50 to 80%) for figures and capital titles. Geist for everything that is read. Both are SIL OFL and self-hosted.

## Layout

390 px first, 16 px gutters, 4 px rhythm. The main action sits in the lower 40% of the screen. One page scroller.

## Elevation & Depth

Three flat steps: background, surface, raised. Blur only on round controls that sit over a photograph.

## Shapes

Photos run square to the edge. Panels are 14 to 20 px. Buttons are pills. Bars have 2 to 3 px corners.

## Components

See `index.html`. Fill numeral, day rail, macro bar, set blocks, steppers and the primary button carry the look.

## Do's and Don'ts

- Do keep one figure at stage size on a screen.
- Do put the result inside the button that caused it.
- Don't use rings, dials or drawn illustrations.
- Don't put white text on orange.
- Don't put a ring or box on a focused text field.
