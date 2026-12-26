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

Status: the chosen direction (December 26, 2026). It is not the app's contract yet: that is still `DESIGN.md` at the repo root, and no app code has changed. Every screen in this style is in `../../../prototype/2026-12-26-floodlight/`. Direction B, Top Shelf, is saved in `../b/` and `../../../prototype/2026-12-26-top-shelf/`.

## Overview

A stadium at night. Black ground, one photograph with the light on it, one very large condensed figure or word, one orange action by the thumb. The figure is the gauge: orange fills it from the bottom as the job gets done.

## Colors

Signal orange is the only hot colour. It means the next thing to do, progress, or where you are now, and nothing else. It always carries black text; white on orange fails 4.5:1. No orange panels, screens or body text. Protein is white, carbs peach, fat grey, always in that order and always labelled.

A white screen with black text marks something finished or earned. Keep it to about two in a section, so it still feels like a reward.

## Typography

Anybody at condensed widths (50 to 80%) for figures and capital titles. Giant type is sized against the screen's width, so it fits from 320 to 430 px. Geist for everything that is read. Both are SIL OFL and self-hosted. Body 16 px, labels 14 px, nothing under 12 px.

## Layout

390 px first, 16 px gutters, 4 px rhythm, inside the phone's safe areas. The main action sits in the lower 40% of the screen. One page scroller.

Each screen has one lead: the thing you see first. No two screens share a lead, and a list of hairline rows under a title is the exception. When a screen has little to say, make the lead bigger. Don't fill the space with cards.

## Photographs

One per screen, square to the edge, and it must show what the words say. With no true photo, lead with type or a plain white figure. Words sit on the dark end of the shade, never on bright food, a face or hands. Food cut-outs stand on black, large, one or two at a time.

## The fill

Orange rises in a figure only when it counts up toward a total, and the total stands beside it (712 of 2,195 kcal). Countdowns and plain amounts stay white. Every figure has its unit.

## Elevation & Depth

Three flat steps: background, surface, raised. Blur only on round controls that sit over a photograph.

## Shapes

Panels are 14 to 20 px. Buttons are pills. Bars have 2 to 3 px corners.

## Components

Shared basics: type sizes, pill buttons, chips, round icon buttons, tab bar, switch, field, straight bar, photo layer, filling figure. Everything else, such as rows, macro displays, steppers and post layouts, is drawn for its own screen.

## States

- Done: the button turns white and says what happened.
- Empty: say what goes here. The orange button fills it.
- Error: say what happened. The orange button is "Try again".
- Loading: keep the screen's shape and say what is loading.

## Do's and Don'ts

- Do keep one figure at stage size on a screen.
- Do put the result inside the button that caused it.
- Do keep one orange button per screen.
- Don't use rings, dials, line charts, maps or drawn illustrations.
- Don't put white text on orange.
- Don't put a ring or box on a focused text field.
- Don't put a box inside a box.

## Where the ideas come from

Only links are kept here. The pictures belong to their makers.

Savee, [Workout App](https://savee.com/devszerosum/boards/workout-app/): [sneaker shop](https://savee.com/i/h6CUMEo/), [running live activity](https://savee.com/i/pRhrv58/), [post-work relaxation](https://savee.com/i/zX28KIu/), [fitness timer](https://savee.com/i/bRiAgmJ/), [Towpath](https://savee.com/i/omYBovU/).

Mobbin: [Cal AI](https://mobbin.com/screens/cb3f4e20-2375-4264-ad81-f750ceca8829), [Bevel](https://mobbin.com/screens/29136467-97a8-471c-b528-7d45f38890ed), [Amazon Fresh](https://mobbin.com/screens/5ee7fc4c-b120-4372-a3c9-8eab9618ddb5), [Runna](https://mobbin.com/screens/00449989-971e-464c-825d-6a9b91d68862). The recipe references are listed in the prototype's README.
