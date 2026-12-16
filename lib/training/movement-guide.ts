/**
 * Curated movement guidance (3 short form cues, equipment label, side) and local SVG art lookup
 * for every catalog movement plus free-typed exercises. Pure static data; zero external URLs.
 */
import manifest from "@/public/training-art/manifest.json";
import { exerciseKey } from "@/lib/training/shared";
import { movementCategory, type Equipment, type MovementCategory } from "@/lib/training/strength-program";

export type MovementSide = "both" | "each";

export type MovementGuide = {
  cues: readonly [string, string, string];
  equipment: Equipment;
  equipmentLabel: string;
  side: MovementSide;
  category: MovementCategory | "cardio";
};

const ART_MANIFEST: Readonly<Record<string, string>> = manifest;

const FALLBACK_ART: Record<MovementCategory | "cardio", string> = {
  squat: "/training-art/_fallback-squat.svg",
  push: "/training-art/_fallback-push.svg",
  hinge: "/training-art/_fallback-hinge.svg",
  pull: "/training-art/_fallback-pull.svg",
  core: "/training-art/_fallback-core.svg",
  mobility: "/training-art/_fallback-mobility.svg",
  cardio: "/training-art/_fallback-cardio.svg",
};

const GUIDES: Record<string, MovementGuide> = {
  // === SQUAT (Dumbbells) ===
  "goblet squat": {
    cues: [
      "Hold one dumbbell upright at chest height with elbows tucked.",
      "Sit hips between knees while keeping heels planted and chest tall.",
      "Drive through mid-foot to stand tall without locking knees hard.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "1 dumbbell",
    side: "both",
    category: "squat",
  },
  "dumbbell split squat": {
    cues: [
      "Take a long split stance holding dumbbells at your sides.",
      "Lower your back knee straight toward the floor with torso upright.",
      "Push through the front heel to stand; finish all reps before switching.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "each",
    category: "squat",
  },
  "dumbbell reverse lunge": {
    cues: [
      "Hold dumbbells at your sides and step one foot smoothly behind you.",
      "Drop the back knee under your hip while keeping the front shin steady.",
      "Drive off the front foot to return to standing.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "each",
    category: "squat",
  },
  "dumbbell front squat": {
    cues: [
      "Rest the back heads of two dumbbells on your shoulders, elbows high.",
      "Brace your ribs down and lower hips below parallel if comfortable.",
      "Stand smoothly while keeping elbows lifted.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "squat",
  },

  // === PUSH (Dumbbells) ===
  "dumbbell floor press": {
    cues: [
      "Lie on the floor with knees bent and elbows angled ~45° from your ribs.",
      "Lower slowly until the backs of your upper arms kiss the floor.",
      "Press straight up over mid-chest while keeping shoulder blades flat.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "push",
  },
  "dumbbell overhead press": {
    cues: [
      "Stand tall with glutes braced and dumbbells at shoulder height.",
      "Press overhead until biceps frame your ears without arching your low back.",
      "Lower with control back to shoulder level.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "push",
  },
  "dumbbell arnold press": {
    cues: [
      "Start with dumbbells in front of shoulders, palms facing you.",
      "Rotate palms forward as you press overhead in one smooth arc.",
      "Reverse the rotation slowly as you return to the chest.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "push",
  },
  "dumbbell floor fly": {
    cues: [
      "Lie flat with knees bent and dumbbells pressed over chest, palms facing in.",
      "Open arms wide with a soft elbow bend until elbows touch the floor.",
      "Squeeze chest to arc the bells back together.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "push",
  },

  // === HINGE (Dumbbells) ===
  "dumbbell romanian deadlift": {
    cues: [
      "Keep a soft knee bend and glide dumbbells close down the fronts of your thighs.",
      "Push hips straight back until you feel a clear hamstring stretch.",
      "Squeeze glutes to stand tall without leaning back at the top.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "hinge",
  },
  "dumbbell glute bridge": {
    cues: [
      "Lie on your back with knees bent and one dumbbell resting across your hips.",
      "Drive through your heels to lift hips until shoulders, hips, and knees align.",
      "Pause for a beat at the top, then lower with control.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "1 dumbbell",
    side: "both",
    category: "hinge",
  },
  "dumbbell sumo deadlift": {
    cues: [
      "Take a wide stance with toes angled out and dumbbells between your thighs.",
      "Hinge and bend knees so your chest stays proud as bells track down.",
      "Drive the floor apart with your feet to lock out tall.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "hinge",
  },
  "dumbbell single-leg deadlift": {
    cues: [
      "Balance on one slightly bent leg and reach the free heel straight back.",
      "Keep hips square to the floor as dumbbells lower near your shin.",
      "Drive through the standing heel to return upright.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "each",
    category: "hinge",
  },

  // === PULL (Dumbbells) ===
  "dumbbell bent-over row": {
    cues: [
      "Hinge at the hips with a flat back and dumbbells hanging beneath shoulders.",
      "Pull elbows toward your back pockets and pause briefly at the ribs.",
      "Lower all the way with control without rounding your upper back.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "pull",
  },
  "dumbbell gorilla row": {
    cues: [
      "Set a wide stance with two dumbbells resting on the floor between your feet.",
      "Hinge low, press one bell into the floor, and row the opposite bell to your hip.",
      "Alternate sides smoothly while keeping your torso still.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "each",
    category: "pull",
  },
  "dumbbell renegade row": {
    cues: [
      "Set a wide-foot high plank with hands gripping dumbbells under shoulders.",
      "Brace your core so hips stay level as you row one bell to your hip.",
      "Place it down softly and switch sides.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "each",
    category: "pull",
  },
  "dumbbell reverse fly": {
    cues: [
      "Hinge forward with a neutral spine and arms hanging under your chest.",
      "Raise dumbbells out to the sides with a slight elbow bend.",
      "Squeeze shoulder blades gently, then lower slowly.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "Dumbbells",
    side: "both",
    category: "pull",
  },

  // === SQUAT (Bodyweight) ===
  "bodyweight squat": {
    cues: [
      "Stand shoulder-width with toes slightly turned out and weight balanced across feet.",
      "Sit hips back and down while tracking knees over middle toes.",
      "Stand tall and exhale at the top.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "squat",
  },
  "reverse lunge": {
    cues: [
      "Step one foot back and lower both knees toward 90 degrees.",
      "Keep your torso tall and front heel glued to the floor.",
      "Push through the front foot to step back together.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "each",
    category: "squat",
  },
  "split squat": {
    cues: [
      "Set a steady split stance with back heel lifted.",
      "Lower straight down until your back knee hovers above the floor.",
      "Drive through the front leg to rise smoothly.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "each",
    category: "squat",
  },
  "sumo squat": {
    cues: [
      "Step feet wider than shoulders with toes turned out ~35°.",
      "Drop hips straight down while pressing knees wide.",
      "Stand tall by squeezing glutes and inner thighs.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "squat",
  },

  // === PUSH (Bodyweight) ===
  "push-up": {
    cues: [
      "Place hands slightly wider than shoulders and brace a straight line head to heels.",
      "Lower your chest toward the floor with elbows angled ~45° back.",
      "Press the floor away evenly without letting hips sag.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "push",
  },
  "pike push-up": {
    cues: [
      "Lift hips high into an inverted V with hands shoulder-width apart.",
      "Lower the crown of your head forward between your hands.",
      "Press straight back up through shoulders to full extension.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "push",
  },
  "wide push-up": {
    cues: [
      "Set hands wider than shoulder width while keeping your core braced.",
      "Lower slowly until chest nears the floor.",
      "Drive smoothly back to plank without shrugging shoulders.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "push",
  },
  "diamond push-up": {
    cues: [
      "Bring thumbs and index fingers close under mid-chest in a diamond shape.",
      "Keep elbows tracking back close to your ribs as you lower.",
      "Press up smoothly; drop to knees if hips start to dip.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "push",
  },

  // === HINGE (Bodyweight) ===
  "glute bridge": {
    cues: [
      "Lie on your back with heels under knees and arms relaxed on the floor.",
      "Tuck pelvis slightly and drive through heels to raise hips.",
      "Hold one second at the top before lowering slowly.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "hinge",
  },
  "single-leg glute bridge": {
    cues: [
      "Extend one leg straight in line with the opposite thigh.",
      "Drive through the planted heel to lift hips without twisting.",
      "Lower with control and complete all reps per side.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "each",
    category: "hinge",
  },
  "bodyweight good morning": {
    cues: [
      "Place fingertips lightly behind ears with soft knees and flat back.",
      "Push hips straight back until torso is near parallel to the floor.",
      "Squeeze glutes to stand tall.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "hinge",
  },
  "single-leg hip hinge": {
    cues: [
      "Stand tall on one foot and reach the back heel toward the wall behind you.",
      "Keep hips level and spine long as your torso tilts forward.",
      "Return to standing using the standing glute and hamstring.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "each",
    category: "hinge",
  },

  // === PULL (Bodyweight) ===
  "superman pull": {
    cues: [
      "Lie face down with arms extended overhead and neck neutral.",
      "Lift chest slightly and pull elbows down toward your ribs.",
      "Reach back out smoothly and lower with control.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "pull",
  },
  "reverse snow angel": {
    cues: [
      "Lie prone with forehead hovering off the floor and thumbs pointing up.",
      "Sweep straight arms from overhead down toward your hips.",
      "Keep shoulder blades engaged as you return overhead.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "pull",
  },
  "prone w raise": {
    cues: [
      "Lie face down with elbows bent into a W shape beside your shoulders.",
      "Lift forearms and squeeze shoulder blades down and together.",
      "Pause briefly, then lower without shrugging your neck.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "pull",
  },
  "prone t raise": {
    cues: [
      "Lie face down with arms straight out to the sides in a T, thumbs up.",
      "Lift arms a few inches by squeezing the upper back.",
      "Hold one beat and lower slowly.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "pull",
  },

  // === CORE ===
  "forearm plank": {
    cues: [
      "Stack elbows directly under shoulders and press forearms into the floor.",
      "Tuck tailbone slightly so ribs and hips form one solid line.",
      "Breathe steadily through the nose without letting hips sag.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "core",
  },
  "dead bug": {
    cues: [
      "Lie on your back with knees over hips and arms reaching to the ceiling.",
      "Press low back gently into the floor as opposite arm and leg extend.",
      "Exhale to return to center and switch sides smoothly.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "each",
    category: "core",
  },
  "hollow body hold": {
    cues: [
      "Flatten low back against the floor and lift shoulder blades slightly.",
      "Extend legs and arms only as low as your low back stays glued down.",
      "Keep steady short breaths throughout the hold.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "core",
  },
  "mountain climber": {
    cues: [
      "Start in a strong high plank with shoulders stacked over wrists.",
      "Drive one knee toward your chest, then switch legs with light feet.",
      "Keep hips steady instead of bouncing up and down.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "each",
    category: "core",
  },
  "dumbbell suitcase carry": {
    cues: [
      "Hold one heavy dumbbell at your side like a suitcase.",
      "Walk slowly with shoulders level, resisting any lean toward the weight.",
      "Switch hands halfway or on the next set.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "1 dumbbell",
    side: "each",
    category: "core",
  },
  "dumbbell russian twist": {
    cues: [
      "Sit tall, lean back slightly with braced abs, and hold one dumbbell at chest.",
      "Rotate shoulders side to side with control instead of swinging arms.",
      "Keep heels grounded or hovering with a steady low back.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "1 dumbbell",
    side: "each",
    category: "core",
  },
  "weighted dead bug": {
    cues: [
      "Hold one dumbbell straight over your chest with both hands.",
      "Keep low back pressed down as you extend one leg at a time.",
      "Exhale slowly as you draw each knee back over your hip.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "1 dumbbell",
    side: "each",
    category: "core",
  },
  "dumbbell side bend": {
    cues: [
      "Stand tall holding one dumbbell at your side with ribs stacked over hips.",
      "Tip slightly to the weighted side, then pull upright using the opposite oblique.",
      "Avoid twisting forward or backward.",
    ],
    equipment: "dumbbells",
    equipmentLabel: "1 dumbbell",
    side: "each",
    category: "core",
  },

  // === MOBILITY ===
  "world's greatest stretch": {
    cues: [
      "Step into a long lunge and drop your inside elbow toward your front ankle.",
      "Rotate your chest open and reach that arm tall toward the ceiling.",
      "Hold for a slow breath, then switch sides.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Mat / floor",
    side: "each",
    category: "mobility",
  },
  "cat-cow flow": {
    cues: [
      "Start on hands and knees with wrists under shoulders and knees under hips.",
      "Inhale to drop your belly gently and lift your chest.",
      "Exhale to press the floor away and round your spine smoothly.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Mat / floor",
    side: "both",
    category: "mobility",
  },
  "90/90 hip switch": {
    cues: [
      "Sit with both knees bent at 90 degrees, one shin in front and one to the side.",
      "Keep heels planted as you lift both knees and rotate smoothly to the other side.",
      "Use fingertips behind you for support if needed.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Mat / floor",
    side: "each",
    category: "mobility",
  },
  "thoracic open book": {
    cues: [
      "Lie on your side with top knee resting on the floor and arms stacked in front.",
      "Sweep your top arm across your chest toward the opposite side, following with your eyes.",
      "Pause for a slow exhale while keeping your top knee grounded.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Mat / floor",
    side: "each",
    category: "mobility",
  },
  "deep squat hold": {
    cues: [
      "Sink into the bottom of a comfortable squat with heels down if possible.",
      "Use elbows gently against inner knees to keep your chest open.",
      "Breathe slowly into your ribs and hips for the hold.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Bodyweight",
    side: "both",
    category: "mobility",
  },
  "downward dog pedal": {
    cues: [
      "Press hands firmly into the floor and lift hips high into an inverted V.",
      "Alternately bend one knee while easing the opposite heel toward the floor.",
      "Keep shoulders long away from your ears.",
    ],
    equipment: "bodyweight",
    equipmentLabel: "Mat / floor",
    side: "each",
    category: "mobility",
  },
};

const GENERIC_GUIDE: MovementGuide = {
  cues: [
    "Set a steady stance and brace your core before starting each rep.",
    "Move through a comfortable, controlled range without rushing.",
    "Match your breathing to the tempo: exhale on effort.",
  ],
  equipment: "bodyweight",
  equipmentLabel: "Floor space",
  side: "both",
  category: "cardio",
};

/** Guaranteed local SVG path for any movement name (catalog art -> category fallback -> cardio fallback). */
export function movementArtSrc(name: string): string {
  const key = exerciseKey(name);
  if (key && ART_MANIFEST[key]) return ART_MANIFEST[key];
  const category = movementCategory(name) ?? inferFallbackCategory(key);
  return FALLBACK_ART[category];
}

function inferFallbackCategory(key: string): MovementCategory | "cardio" {
  if (/\b(squat|lunge|split|step-?up|leg press)\b/.test(key)) return "squat";
  if (/\b(press|push-?up|dip|fly|chest|bench|shoulder)\b/.test(key)) return "push";
  if (/\b(deadlift|hinge|rdl|bridge|hip thrust|good morning|swing)\b/.test(key)) return "hinge";
  if (/\b(row|pull-?up|chin-?up|curl|lat|pull|raise)\b/.test(key)) return "pull";
  if (/\b(plank|bug|crunch|hollow|twist|carry|ab|core|climber)\b/.test(key)) return "core";
  if (/\b(stretch|mobility|flow|yoga|cat-?cow|thoracic|hip|dog|hold)\b/.test(key)) return "mobility";
  return "cardio";
}

/** Curated 3-cue guidance for a movement, falling back cleanly for free-typed exercises. */
export function movementGuideFor(name: string): MovementGuide {
  const key = exerciseKey(name);
  if (key && GUIDES[key]) return GUIDES[key];
  const category = movementCategory(name) ?? inferFallbackCategory(key);
  const equipment: Equipment = /\b(dumbbell|db|kettlebell|goblet|weighted)\b/.test(key) ? "dumbbells" : "bodyweight";
  return {
    ...GENERIC_GUIDE,
    equipment,
    equipmentLabel: equipment === "dumbbells" ? "Dumbbells" : "Bodyweight",
    category,
  };
}
