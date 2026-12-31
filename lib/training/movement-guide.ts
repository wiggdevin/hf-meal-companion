// Curated movement form cues, equipment metadata, and local SVG art lookup.
import manifest from "@/public/training-art/manifest.json";
import { exerciseKey } from "@/lib/training/shared";
import { movementCategory, type Equipment, type MovementCategory } from "@/lib/training/strength-program";

export type MovementSide = "both" | "each";
export type MovementGuide = { cues: readonly [string, string, string]; equipment: Equipment; equipmentLabel: string; side: MovementSide; category: MovementCategory | "cardio" };
type Cat = MovementCategory | "cardio";

const ART_MANIFEST: Readonly<Record<string, string>> = manifest;
const FALLBACK_ART: Record<Cat, string> = {
  squat: "/training-art/_fallback-squat.svg", push: "/training-art/_fallback-push.svg",
  hinge: "/training-art/_fallback-hinge.svg", pull: "/training-art/_fallback-pull.svg",
  core: "/training-art/_fallback-core.svg", mobility: "/training-art/_fallback-mobility.svg",
  cardio: "/training-art/_fallback-cardio.svg",
};
const g = (equipment: Equipment, equipmentLabel: string, side: MovementSide, category: MovementCategory, c1: string, c2: string, c3: string): MovementGuide =>
  ({ cues: [c1, c2, c3], equipment, equipmentLabel, side, category });

const GUIDES: Record<string, MovementGuide> = {
  "goblet squat": g("dumbbells", "1 dumbbell", "both", "squat", "Hold one dumbbell upright at chest height with elbows tucked.", "Sit hips between knees while keeping heels planted and chest tall.", "Drive through mid-foot to stand tall without locking knees hard."),
  "dumbbell split squat": g("dumbbells", "Dumbbells", "each", "squat", "Take a long split stance holding dumbbells at your sides.", "Lower your back knee straight toward the floor with torso upright.", "Push through the front heel to stand; finish all reps before switching."),
  "dumbbell reverse lunge": g("dumbbells", "Dumbbells", "each", "squat", "Hold dumbbells at your sides and step one foot smoothly behind you.", "Drop the back knee under your hip while keeping the front shin steady.", "Drive off the front foot to return to standing."),
  "dumbbell front squat": g("dumbbells", "Dumbbells", "both", "squat", "Rest the back heads of two dumbbells on your shoulders, elbows high.", "Brace your ribs down and lower hips below parallel if comfortable.", "Stand smoothly while keeping elbows lifted."),
  "dumbbell floor press": g("dumbbells", "Dumbbells", "both", "push", "Lie on the floor with knees bent and elbows angled ~45\u00b0 from your ribs.", "Lower slowly until the backs of your upper arms kiss the floor.", "Press straight up over mid-chest while keeping shoulder blades flat."),
  "dumbbell overhead press": g("dumbbells", "Dumbbells", "both", "push", "Stand tall with glutes braced and dumbbells at shoulder height.", "Press overhead until biceps frame your ears without arching your low back.", "Lower with control back to shoulder level."),
  "dumbbell arnold press": g("dumbbells", "Dumbbells", "both", "push", "Start with dumbbells in front of shoulders, palms facing you.", "Rotate palms forward as you press overhead in one smooth arc.", "Reverse the rotation slowly as you return to the chest."),
  "dumbbell floor fly": g("dumbbells", "Dumbbells", "both", "push", "Lie flat with knees bent and dumbbells pressed over chest, palms facing in.", "Open arms wide with a soft elbow bend until elbows touch the floor.", "Squeeze chest to arc the bells back together."),
  "dumbbell romanian deadlift": g("dumbbells", "Dumbbells", "both", "hinge", "Keep a soft knee bend and glide dumbbells close down the fronts of your thighs.", "Push hips straight back until you feel a clear hamstring stretch.", "Squeeze glutes to stand tall without leaning back at the top."),
  "dumbbell glute bridge": g("dumbbells", "1 dumbbell", "both", "hinge", "Lie on your back with knees bent and one dumbbell resting across your hips.", "Drive through your heels to lift hips until shoulders, hips, and knees align.", "Pause for a beat at the top, then lower with control."),
  "dumbbell sumo deadlift": g("dumbbells", "Dumbbells", "both", "hinge", "Take a wide stance with toes angled out and dumbbells between your thighs.", "Hinge and bend knees so your chest stays proud as bells track down.", "Drive the floor apart with your feet to lock out tall."),
  "dumbbell single-leg deadlift": g("dumbbells", "Dumbbells", "each", "hinge", "Balance on one slightly bent leg and reach the free heel straight back.", "Keep hips square to the floor as dumbbells lower near your shin.", "Drive through the standing heel to return upright."),
  "dumbbell bent-over row": g("dumbbells", "Dumbbells", "both", "pull", "Hinge at the hips with a flat back and dumbbells hanging beneath shoulders.", "Pull elbows toward your back pockets and pause briefly at the ribs.", "Lower all the way with control without rounding your upper back."),
  "dumbbell gorilla row": g("dumbbells", "Dumbbells", "each", "pull", "Set a wide stance with two dumbbells resting on the floor between your feet.", "Hinge low, press one bell into the floor, and row the opposite bell to your hip.", "Alternate sides smoothly while keeping your torso still."),
  "dumbbell renegade row": g("dumbbells", "Dumbbells", "each", "pull", "Set a wide-foot high plank with hands gripping dumbbells under shoulders.", "Brace your core so hips stay level as you row one bell to your hip.", "Place it down softly and switch sides."),
  "dumbbell reverse fly": g("dumbbells", "Dumbbells", "both", "pull", "Hinge forward with a neutral spine and arms hanging under your chest.", "Raise dumbbells out to the sides with a slight elbow bend.", "Squeeze shoulder blades gently, then lower slowly."),
  "bodyweight squat": g("bodyweight", "Bodyweight", "both", "squat", "Stand shoulder-width with toes slightly turned out and weight balanced across feet.", "Sit hips back and down while tracking knees over middle toes.", "Stand tall and exhale at the top."),
  "reverse lunge": g("bodyweight", "Bodyweight", "each", "squat", "Step one foot back and lower both knees toward 90 degrees.", "Keep your torso tall and front heel glued to the floor.", "Push through the front foot to step back together."),
  "split squat": g("bodyweight", "Bodyweight", "each", "squat", "Set a steady split stance with back heel lifted.", "Lower straight down until your back knee hovers above the floor.", "Drive through the front leg to rise smoothly."),
  "sumo squat": g("bodyweight", "Bodyweight", "both", "squat", "Step feet wider than shoulders with toes turned out ~35\u00b0.", "Drop hips straight down while pressing knees wide.", "Stand tall by squeezing glutes and inner thighs."),
  "push-up": g("bodyweight", "Bodyweight", "both", "push", "Place hands slightly wider than shoulders and brace a straight line head to heels.", "Lower your chest toward the floor with elbows angled ~45\u00b0 back.", "Press the floor away evenly without letting hips sag."),
  "pike push-up": g("bodyweight", "Bodyweight", "both", "push", "Lift hips high into an inverted V with hands shoulder-width apart.", "Lower the crown of your head forward between your hands.", "Press straight back up through shoulders to full extension."),
  "wide push-up": g("bodyweight", "Bodyweight", "both", "push", "Set hands wider than shoulder width while keeping your core braced.", "Lower slowly until chest nears the floor.", "Drive smoothly back to plank without shrugging shoulders."),
  "diamond push-up": g("bodyweight", "Bodyweight", "both", "push", "Bring thumbs and index fingers close under mid-chest in a diamond shape.", "Keep elbows tracking back close to your ribs as you lower.", "Press up smoothly; drop to knees if hips start to dip."),
  "glute bridge": g("bodyweight", "Bodyweight", "both", "hinge", "Lie on your back with heels under knees and arms relaxed on the floor.", "Tuck pelvis slightly and drive through heels to raise hips.", "Hold one second at the top before lowering slowly."),
  "single-leg glute bridge": g("bodyweight", "Bodyweight", "each", "hinge", "Extend one leg straight in line with the opposite thigh.", "Drive through the planted heel to lift hips without twisting.", "Lower with control and complete all reps per side."),
  "bodyweight good morning": g("bodyweight", "Bodyweight", "both", "hinge", "Place fingertips lightly behind ears with soft knees and flat back.", "Push hips straight back until torso is near parallel to the floor.", "Squeeze glutes to stand tall."),
  "single-leg hip hinge": g("bodyweight", "Bodyweight", "each", "hinge", "Stand tall on one foot and reach the back heel toward the wall behind you.", "Keep hips level and spine long as your torso tilts forward.", "Return to standing using the standing glute and hamstring."),
  "superman pull": g("bodyweight", "Bodyweight", "both", "pull", "Lie face down with arms extended overhead and neck neutral.", "Lift chest slightly and pull elbows down toward your ribs.", "Reach back out smoothly and lower with control."),
  "reverse snow angel": g("bodyweight", "Bodyweight", "both", "pull", "Lie prone with forehead hovering off the floor and thumbs pointing up.", "Sweep straight arms from overhead down toward your hips.", "Keep shoulder blades engaged as you return overhead."),
  "prone w raise": g("bodyweight", "Bodyweight", "both", "pull", "Lie face down with elbows bent into a W shape beside your shoulders.", "Lift forearms and squeeze shoulder blades down and together.", "Pause briefly, then lower without shrugging your neck."),
  "prone t raise": g("bodyweight", "Bodyweight", "both", "pull", "Lie face down with arms straight out to the sides in a T, thumbs up.", "Lift arms a few inches by squeezing the upper back.", "Hold one beat and lower slowly."),
  "forearm plank": g("bodyweight", "Bodyweight", "both", "core", "Stack elbows directly under shoulders and press forearms into the floor.", "Tuck tailbone slightly so ribs and hips form one solid line.", "Breathe steadily through the nose without letting hips sag."),
  "dead bug": g("bodyweight", "Bodyweight", "each", "core", "Lie on your back with knees over hips and arms reaching to the ceiling.", "Press low back gently into the floor as opposite arm and leg extend.", "Exhale to return to center and switch sides smoothly."),
  "hollow body hold": g("bodyweight", "Bodyweight", "both", "core", "Flatten low back against the floor and lift shoulder blades slightly.", "Extend legs and arms only as low as your low back stays glued down.", "Keep steady short breaths throughout the hold."),
  "mountain climber": g("bodyweight", "Bodyweight", "each", "core", "Start in a strong high plank with shoulders stacked over wrists.", "Drive one knee toward your chest, then switch legs with light feet.", "Keep hips steady instead of bouncing up and down."),
  "dumbbell suitcase carry": g("dumbbells", "1 dumbbell", "each", "core", "Hold one heavy dumbbell at your side like a suitcase.", "Walk slowly with shoulders level, resisting any lean toward the weight.", "Switch hands halfway or on the next set."),
  "dumbbell russian twist": g("dumbbells", "1 dumbbell", "each", "core", "Sit tall, lean back slightly with braced abs, and hold one dumbbell at chest.", "Rotate shoulders side to side with control instead of swinging arms.", "Keep heels grounded or hovering with a steady low back."),
  "weighted dead bug": g("dumbbells", "1 dumbbell", "each", "core", "Hold one dumbbell straight over your chest with both hands.", "Keep low back pressed down as you extend one leg at a time.", "Exhale slowly as you draw each knee back over your hip."),
  "dumbbell side bend": g("dumbbells", "1 dumbbell", "each", "core", "Stand tall holding one dumbbell at your side with ribs stacked over hips.", "Tip slightly to the weighted side, then pull upright using the opposite oblique.", "Avoid twisting forward or backward."),
  "world's greatest stretch": g("bodyweight", "Mat / floor", "each", "mobility", "Step into a long lunge and drop your inside elbow toward your front ankle.", "Rotate your chest open and reach that arm tall toward the ceiling.", "Hold for a slow breath, then switch sides."),
  "cat-cow flow": g("bodyweight", "Mat / floor", "both", "mobility", "Start on hands and knees with wrists under shoulders and knees under hips.", "Inhale to drop your belly gently and lift your chest.", "Exhale to press the floor away and round your spine smoothly."),
  "90/90 hip switch": g("bodyweight", "Mat / floor", "each", "mobility", "Sit with both knees bent at 90 degrees, one shin in front and one to the side.", "Keep heels planted as you lift both knees and rotate smoothly to the other side.", "Use fingertips behind you for support if needed."),
  "thoracic open book": g("bodyweight", "Mat / floor", "each", "mobility", "Lie on your side with top knee resting on the floor and arms stacked in front.", "Sweep your top arm across your chest toward the opposite side, following with your eyes.", "Pause for a slow exhale while keeping your top knee grounded."),
  "deep squat hold": g("bodyweight", "Bodyweight", "both", "mobility", "Sink into the bottom of a comfortable squat with heels down if possible.", "Use elbows gently against inner knees to keep your chest open.", "Breathe slowly into your ribs and hips for the hold."),
  "downward dog pedal": g("bodyweight", "Mat / floor", "each", "mobility", "Press hands firmly into the floor and lift hips high into an inverted V.", "Alternately bend one knee while easing the opposite heel toward the floor.", "Keep shoulders long away from your ears."),
};

/** Done per side, but the sides take turns within one set. */
const TAKES_TURNS = new Set(["dumbbell gorilla row", "dumbbell renegade row", "dead bug", "weighted dead bug", "mountain climber",
  "dumbbell russian twist", "90/90 hip switch", "downward dog pedal"]);
const HARDER: Record<string, string> = {
  "bodyweight squat": "Split squat", "sumo squat": "Split squat", "push-up": "Diamond push-up", "wide push-up": "Diamond push-up",
  "glute bridge": "Single-leg glute bridge", "bodyweight good morning": "Single-leg hip hinge",
};
const own = <T>(from: Record<string, T>, name: string): T | undefined => { const key = exerciseKey(name); return Object.hasOwn(from, key) ? from[key] : undefined; };
/** The library has this movement without weights. A name it does not know is not one, although the general guide calls it bodyweight. */
export const isBodyweightMove = (name: string): boolean => own(GUIDES, name)?.equipment === "bodyweight";
/** One set is for one side, and the next one for the other. */
export const isOneSided = (name: string): boolean => own(GUIDES, name)?.side === "each" && !TAKES_TURNS.has(exerciseKey(name));
/** The movement to go on to once more reps stop helping, if the library has one. */
export const harderThan = (name: string): string | undefined => own(HARDER, name);

const GENERIC_CUES: readonly [string, string, string] = [
  "Set a steady stance and brace your core before starting each rep.",
  "Move through a comfortable, controlled range without rushing.",
  "Match your breathing to the tempo: exhale on effort.",
];
const CATEGORY_PATTERNS: readonly [RegExp, MovementCategory][] = [
  [/\b(squat|lunge|split|step-?up|leg press)\b/, "squat"],
  [/\b(press|push-?up|dip|fly|chest|bench|shoulder)\b/, "push"],
  [/\b(deadlift|hinge|rdl|bridge|hip thrust|good morning|swing)\b/, "hinge"],
  [/\b(row|pull-?up|chin-?up|curl|lat|pull|raise)\b/, "pull"],
  [/\b(plank|bug|crunch|hollow|twist|carry|ab|core|climber)\b/, "core"],
  [/\b(stretch|mobility|flow|yoga|cat-?cow|thoracic|hip|dog|hold)\b/, "mobility"],
];
const inferFallbackCategory = (key: string): Cat => CATEGORY_PATTERNS.find(([re]) => re.test(key))?.[1] ?? "cardio";

export function movementArtSrc(name: string): string {
  const key = exerciseKey(name);
  return (key && ART_MANIFEST[key]) || FALLBACK_ART[movementCategory(name) ?? inferFallbackCategory(key)];
}

export function movementGuideFor(name: string): MovementGuide {
  const key = exerciseKey(name), known = own(GUIDES, name);
  if (known) return known;
  const equipment: Equipment = /\b(dumbbell|db|kettlebell|goblet|weighted)\b/.test(key) ? "dumbbells" : "bodyweight";
  return { cues: GENERIC_CUES, equipment, equipmentLabel: equipment === "dumbbells" ? "Dumbbells" : "Bodyweight", side: "both", category: movementCategory(name) ?? inferFallbackCategory(key) };
}
