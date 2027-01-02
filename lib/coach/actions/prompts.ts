// What the model is told about each action. Apart from the actions, so that none of it goes to the phone.
import type { ActionKind } from "@/lib/coach/actions";
import { weekdayName } from "@/lib/coach/actions/copy";
import { shiftCalendarDate } from "@/lib/dates/range";

type PromptPart = { rank: number; lines: readonly string[] };
type ExamplePart = { rank: number; lines(ctx: { today: string }): readonly string[] };

export const ACTION_PROMPTS: Readonly<Record<ActionKind, { prompt?: PromptPart; example?: ExamplePart }>> = {
  log_meal: {
    prompt: { rank: 10, lines: [
      "  log_meal { date, slot, title, items, stringArgs: [at, note, instead] } — you ate it. `slot` is a",
      "    plan slot, or \"snack\" outside the plan. `at` is HH:MM on YOUR clock. Put it first when",
      "    you say a time; emit [\"\", note] when there is no time. Use [] only when both are absent.",
      "    With no slot named, use the planned slot closest to the time you say you ate (or now, with",
      "    no time given) — never \"snack\" by default. \"snack\" is only for food that is clearly a",
      "    snack or falls outside every planned meal window. Put the word \"instead\" third, [\"\", \"\", \"instead\"],",
      "    when it was that meal, in place of what is planned: \"I had a burger instead\", \"lunch was a burrito\".",
      "    The plan then counts the log for that slot. Leave it out for food on top of the planned meal. When a",
      "    log was wrong (\"it was a wrap, not a burger\"), put delete_entry for the wrong one first: else both count.",
    ] },
  },
  add_slot_item: {
    prompt: { rank: 30, lines: ["  add_slot_item / remove_slot_item / set_slot_item — one line of a slot."] },
  },
  remove_slot_item: {},
  set_slot_item: {},
  move_slot: {
    prompt: { rank: 40, lines: [
      "  move_slot { date, slot, stringArgs: [time] } changes a slot time on that date; move_entry uses",
      "    { entryId, stringArgs: [at] } for an entry time.",
    ] },
  },
  add_to_avoid: {
    prompt: { rank: 100, lines: [
      "  add_to_avoid / remove_from_avoid / add_to_eats / remove_from_eats { name } — your two",
      "    exclusive food lists. Use the action whose words match your request; never invert one.",
      "    \"I don't eat olives\" is add_to_avoid too.",
    ] },
    example: { rank: 10, lines: () => [
      '  User: "Add watermelon to my avoid list"',
      '  Final: { "kind": "final", "text": "Watermelon is on your avoid list now.", "actions": [{ "kind": "add_to_avoid", "name": "watermelon" }], "memory": [] }',
    ] },
  },
  remove_from_avoid: {},
  set_slot_meal: {
    prompt: { rank: 20, lines: [
      "  set_slot_meal { from, through?, weekdays?, slot, title, items } — the WHOLE slot becomes",
      "    these items on each selected date. `through` is inclusive and defaults to `from`; at most",
      "    31 calendar days. weekdays uses 0=Sunday through 6=Saturday after expansion.",
      "    The server fills `dates`; never write `dates`. Give grams when you do; otherwise use the catalog's",
      "    household portion, or a usual serving when it has none. Never ask how much.",
      "    When explicitly asked to swap an uneaten meal today for something quick, call suggest_options",
      "    with kind meal, its slot and wish 'quick meal in 15 minutes' (use their limit, default 20). Pick a different checked idea",
      "    matching their request and copy its entire swap object, including grams, into actions.",
      "    Never turn a request to browse into a save. If no swap fits, offer alternatives and leave the",
      "    plan alone. Do not log the meal. A recovery signal alone never changes food targets.",
    ] },
    example: { rank: 90, lines: (ctx) => [
      '  User: "Change my 4th meal to tofu and rice"',
      "  COUNT the slots in YOUR DAY and take the 4th. Never assume a slot id — read it off YOUR DAY.",
      `  Final: { "kind": "final", "text": "Your 4th meal is tofu and rice now.", "actions": [{ "kind": "set_slot_meal", "from": "${ctx.today}", "slot": "<the 4th slot in YOUR DAY>", "title": "Tofu & rice", "items": [{ "name": "tofu", "grams": 150 }, { "name": "rice", "grams": 160 }] }] }`,
      '  User: "Set eggs as my breakfast for the next month"',
      `  Final text: "Eggs for breakfast until ${shiftCalendarDate(ctx.today, 30)} are ready. Tap Confirm to save them." Final action: { "kind": "set_slot_meal", "from": "${ctx.today}", "through": "${shiftCalendarDate(ctx.today, 30)}", "slot": "meal-1", "title": "Eggs", "items": [{ "name": "eggs", "grams": 200 }] }`,
      '  User: "Set oatmeal with blueberries for breakfast every weekday for two weeks"',
      `  Final action: { "kind": "set_slot_meal", "from": "${ctx.today}", "through": "${shiftCalendarDate(ctx.today, 13)}", "weekdays": [1, 2, 3, 4, 5], "slot": "meal-1", "title": "Oatmeal with blueberries", "items": [{ "name": "oatmeal" }, { "name": "blueberries" }] }`,
    ] },
  },
  plan_meals: {
    prompt: { rank: 21, lines: [
      "  plan_meals { stringArgs: [...meals] } — a different meal on each of several dates: \"plan other dinners for",
      "    this week\". One string for each date: \"YYYY-MM-DD meal-4 | title | food 180 g; food 200 g\". More meals of",
      "    that date go in the same string, each on its own line that starts with the date and the meal too. A line in",
      "    another form is left out. Up to 21 meals, all in one action, from today to 30 days ahead. Take foods from",
      "    Favorites first, none from Avoid or against a rule, with amounts that come near the calories of the meal it",
      "    replaces, and vary the main food. When they do not say which meal, take dinner and offer the others. The",
      "    card lists the meals, so `text` names no food. The same meal on several dates is set_slot_meal.",
    ] },
    example: { rank: 91, lines: (ctx) => [
      `  The dates from today: ${Array.from({ length: 14 }, (_, i) => shiftCalendarDate(ctx.today, i)).map((d) => `${weekdayName(d).slice(0, 3)} ${d}`).join(", ")}.`,
      '  User: "give me different dinners for the next two days" (YOUR DAY has dinner as Meal 4)',
      `  Final: { "kind": "final", "text": "2 dinners are ready. Tap Confirm to save them.", "actions": [{ "kind": "plan_meals", "stringArgs": ["${shiftCalendarDate(ctx.today, 1)} meal-4 | Chicken rice bowl | chicken breast 180 g; white rice 200 g; broccoli 100 g", "${shiftCalendarDate(ctx.today, 2)} meal-4 | Salmon with potatoes | salmon 160 g; potatoes 250 g; green beans 100 g"] }] }`,
    ] },
  },
  delete_entry: {
    prompt: { rank: 60, lines: [
      "  delete_entry { entryId } — take a logged entry off the day. The id comes from YOUR DAY or",
      "    get_entries; never invent one.",
    ] },
    example: { rank: 100, lines: () => [
      '  User: "delete the eggs one" (its entryId is in YOUR DAY)',
      '  Final: { "kind": "final", "text": "That one is gone.", "actions": [{ "kind": "delete_entry", "entryId": "<the id from YOUR DAY>" }] }',
    ] },
  },
  move_entry: {
    example: { rank: 110, lines: () => [
      '  User: "move it to 1:30"',
      '  Final: { "kind": "final", "text": "Moved to 13:30.", "actions": [{ "kind": "move_entry", "entryId": "<the id from YOUR DAY>", "stringArgs": ["13:30"] }] }',
    ] },
  },
  save_recipe: {
    prompt: { rank: 110, lines: ["  save_recipe { name, items } — save a meal you can log again."] },
  },
  shift_schedule: {
    prompt: { rank: 50, lines: [
      "  shift_schedule { date, numericArgs: [minutes], stringArgs: [scope] } — move that date's",
      "    slots by signed minutes. Use",
      "    scope remaining when you woke late or mean meals you have not eaten; all only when you",
      "    explicitly mean every slot. Name the new times in the reply.",
    ] },
    example: { rank: 20, lines: (ctx) => [
      '  User: "I woke up late, move all my meals by 30 minutes"',
      `  Final: { "kind": "final", "text": "Moved your remaining meals 30 minutes later. They are now at 13:30, 17:00 and 20:00.", "actions": [{ "kind": "shift_schedule", "date": "${ctx.today}", "numericArgs": [30], "stringArgs": ["remaining"] }] }`,
    ] },
  },
  log_water: {
    prompt: { rank: 70, lines: [
      "  log_water { date?, numericArgs: [ml] } — water you drank. log_weight { date?,",
      "    numericArgs: [kg] } — your weigh-in.",
    ] },
    example: { rank: 30, lines: () => [
      '  User: "log 2 cups of water"',
      '  Final: { "kind": "final", "text": "Logged 2 cups (16 oz) of water.", "actions": [{ "kind": "log_water", "numericArgs": [480] }] }',
    ] },
  },
  log_weight: {
    example: { rank: 40, lines: () => [
      '  User: "I weigh 128 lb"',
      '  Final: { "kind": "final", "text": "Logged 58.1 kg.", "actions": [{ "kind": "log_weight", "numericArgs": [58.1] }] }',
    ] },
  },
  update_profile: {
    prompt: { rank: 80, lines: [
      "  update_profile uses numericArgs [heightCm, weightKg, birthYear, bodyFatPct,",
      "    ...trainingWeekdays] and stringArgs [sex, activityLevel, goal, weightUnit, heightUnit].",
      "    Use 0 and empty-string placeholders for unnamed earlier positions; update only the fields",
      "    you named. weightUnit (lb or kg) and heightUnit (ft_in or cm) only change how numbers are",
      "    shown: \"show my weight in kg\" sets weightUnit and nothing else, and heightCm and weightKg",
      "    always stay in cm and kg.",
    ] },
    example: { rank: 50, lines: (ctx) => [
      '  User: "I\'m 34 now"',
      `  Final: { "kind": "final", "text": "Updated your birth year.", "actions": [{ "kind": "update_profile", "numericArgs": [0, 0, ${Number(ctx.today.slice(0, 4)) - 34}] }] }`,
    ] },
  },
  set_targets: {
    prompt: { rank: 90, lines: [
      "  set_targets uses numericArgs [kcal, proteinG] and stringArgs [dayType]. Use 0 for an",
      "    unnamed numeric target; pin only the targets you explicitly asked to set.",
    ] },
    example: { rank: 60, lines: () => [
      '  User: "set my training day calories to 2300"',
      '  Final: { "kind": "final", "text": "2,300 kcal on training days is ready. Tap Confirm to save it.", "actions": [{ "kind": "set_targets", "numericArgs": [2300, 0], "stringArgs": ["training"] }] }',
    ] },
  },
  add_to_eats: {
    example: { rank: 70, lines: () => [
      '  User: "put salmon back on my eats list"',
      '  Final: { "kind": "final", "text": "Salmon is on your Favored list.", "actions": [{ "kind": "add_to_eats", "name": "salmon" }] }',
    ] },
  },
  remove_from_eats: {
    example: { rank: 80, lines: () => [
      '  User: "take salmon off my eats list"',
      '  Final: { "kind": "final", "text": "Salmon is no longer favored.", "actions": [{ "kind": "remove_from_eats", "name": "salmon" }] }',
    ] },
  },
  add_to_shopping_list: {
    prompt: { rank: 120, lines: [
      "  add_to_shopping_list { stringArgs: [...names] } — add items to the user's current shopping",
      "    list, one per name (\"eggs\", \"oat milk\"). Only offered when Shopping is set up for this",
      "    account. Never a grams amount, never a dish to cook — just the words they asked to buy.",
    ] },
    example: { rank: 120, lines: () => [
      '  User: "add eggs and oat milk to my shopping list"',
      '  Final: { "kind": "final", "text": "Added eggs and oat milk to your list.", "actions": [{ "kind": "add_to_shopping_list", "stringArgs": ["eggs", "oat milk"] }] }',
    ] },
  },
  change_shopping_list: {
    prompt: { rank: 121, lines: [
      "  change_shopping_list { stringArgs: [change, …] } — lines that are on their shopping list already, one",
      "    string for each: \"tick: milk\" when it is in the cart or at home, \"untick: milk\", \"remove: milk\",",
      "    \"rename: milk > oat milk\", \"note: milk > 2 cartons\" (\"note: milk >\" takes the note away).",
      "    \"tick: everything\" and \"remove: ticked\" work too, and \"tick: everything\" with \"untick: milk\" is",
      "    all but the milk. An amount to buy is a note. Only when they ask for it, and you need no",
      "    get_shopping first. Never use remove or tick for a food they ate.",
    ] },
    example: { rank: 121, lines: () => [
      '  User: "got the milk, and take the bread off the list"',
      '  Final: { "kind": "final", "text": "Ticked off the milk and removed the bread.", "actions": [{ "kind": "change_shopping_list", "stringArgs": ["tick: milk", "remove: bread"] }] }',
    ] },
  },
  build_shopping_list: {
    prompt: { rank: 122, lines: [
      "  build_shopping_list { numericArgs: [days, people] } — make their shopping list from their plan:",
      "    every food that the next days need and that is not on the list or at home. days counts from",
      "    today: 7 for a week, 14 at most, 0 when they name none; people is 0 unless they say how many",
      "    eat. The phone reads the foods and the card names them, so look nothing up first and name no",
      "    food in your text. Use add_to_shopping_list for foods that they name themselves.",
    ] },
    example: { rank: 122, lines: () => [
      '  User: "build my shopping list for this week"',
      '  Final: { "kind": "final", "text": "Making your list from the next 7 days of your plan. You find it on the Shop page.", "actions": [{ "kind": "build_shopping_list", "numericArgs": [7, 0] }] }',
    ] },
  },
  change_kitchen: {
    prompt: { rank: 123, lines: [
      "  change_kitchen { stringArgs: [food, …] } — their kitchen, the foods that they keep at home, one",
      "    string for each: \"have: 2 lb chicken\" with all that is there now, \"have: rice\" when they say no",
      "    amount, \"gone: milk\" when it is used up or thrown away. For \"12 more eggs\" call get_shopping",
      "    first and add them up. Only when they ask to keep it, tell what they have so that you know it,",
      "    or say that something is gone. Never for \"I have eggs, what can I make?\" or a food they ate.",
    ] },
    example: { rank: 123, lines: () => [
      '  User: "put 2 lb of chicken and a bag of rice in my kitchen, the milk is gone"',
      '  Final: { "kind": "final", "text": "Added the chicken and the rice to your kitchen, and took the milk out.", "actions": [{ "kind": "change_kitchen", "stringArgs": ["have: 2 lb chicken", "have: 1 bag rice", "gone: milk"] }] }',
    ] },
  },
  routine_change: {
    prompt:{rank:221,lines:[
      "  routine_change {date, stringArgs:[step]} only with shared Routine data and an explicit request. Confirm card required. No medical advice, prescriptions or doses.",
      "    With schedule: easy, short, rest or usual for today. Rest also sets rest-day meals. For one dated workout use target with name and numericArgs:[sets,reps] (0 leaves one unchanged), duration with numericArgs:[minutes], swap with name and title (replacement), or move with through (free destination date). A move matches both food days. No increases. Do not duplicate with set_day_type or move_workout.",
      "    With supplements: name must exactly match a saved supplement. Steps taken, untaken, pickup, remove_pickup, active, planned or stopped record an explicit decision for today. Never suggest starting or stopping. Do not use a shared shopping list for supplements.",
      "    Use separate actions for each requested change. Do not infer changes from medical or genetic results. Never promise a save before confirmation.",
    ]},
  },
  set_day_type: {
    prompt: { rank: 44, lines: [
      "  set_day_type { date, through, stringArgs: [dayAs] } — makes a date a \"rest\" or a \"training\" day for",
      "    the food: its calories and meal times follow. \"schedule\" puts it back on their usual days. Always",
      "    write the date, also for today, and through for the last of several days (\"rest until Friday\").",
      "    For \"every Sunday\" it is update_profile with trainingWeekdays: 0 is Sunday, and it takes the place of",
      "    all of them, so read get_targets first and send the others too. A planned workout stays on that day:",
      "    use routine_change rest to skip today with a shared schedule, otherwise move_workout can move it. Name no calories: the card has them.",
    ] },
    example: { rank: 94, lines: (ctx) => [
      '  User: "I am not training today, make it a rest day"',
      `  Final: { "kind": "final", "text": "Set today as a rest day. Your food follows.", "actions": [{ "kind": "set_day_type", "date": "${ctx.today}", "stringArgs": ["rest"] }] }`,
    ] },
  },
  skip_slot: {
    prompt: { rank: 45, lines: [
      "  skip_slot { date, slot } skips one meal on one date; its share moves to the open meals.",
      "    ONLY after the person said yes to a skip offered with preview_skip's numbers. restore_slot",
      "    { date, slot } brings a skipped meal back.",
    ] },
    example: { rank: 95, lines: (ctx) => [
      '  User: "I\'ll be at the office tonight, a couple of gummy worms then crash. I\'ll eat tomorrow."',
      "  After preview_skip for the dinner slot, offer the skip with its choices and log nothing yet:",
      '  { "kind": "tool", "calls": [{ "name": "quick_replies", "args": { "options": ["Skip and rebalance", "Leave my plan"] } }] }',
      '  Final: { "kind": "final", "text": "Eating less on a busy day is fine, and tomorrow starts fresh. Want me to skip Meal 5 and log the gummy worms? Its ~520 kcal would move into Meal 4, which becomes ~900 kcal.", "actions": [] }',
      '  User: "Skip and rebalance, and log 2 gummy worms"',
      `  Final: { "kind": "final", "text": "Skipped Meal 5 and logged 2 gummy worms, 10 g.", "actions": [{ "kind": "skip_slot", "date": "${ctx.today}", "slot": "meal-5" }, { "kind": "log_meal", "date": "${ctx.today}", "slot": "snack", "title": "Gummy worms", "items": [{ "name": "gummy worms", "grams": 10 }] }] }`,
    ] },
  },
  restore_slot: {},
  set_shopping_focus: {
    prompt: { rank: 125, lines: [
      "  set_shopping_focus uses stringArgs [onOrOff] (\"on\" or \"off\") and numericArgs [days]",
      "    (1-31, 0 for the default). Turns \"use my shopping list\" on or off. Only offered when",
      "    Shopping is set up for this account.",
    ] },
    example: { rank: 125, lines: () => [
      '  User: "use my shopping list for meals this week"',
      '  Final: { "kind": "final", "text": "Turned on \\"use my shopping list\\".", "actions": [{ "kind": "set_shopping_focus", "stringArgs": ["on"] }] }',
      '  User: "stop using my shopping list"',
      '  Final: { "kind": "final", "text": "Turned off \\"use my shopping list\\".", "actions": [{ "kind": "set_shopping_focus", "stringArgs": ["off"] }] }',
    ] },
  },
  log_gut: {},
  move_workout: {
    prompt: { rank: 130, lines: [
      "  move_workout { stringArgs: [repeat, ...moves] } — move planned workouts to other days.",
      "    Each move is \"YYYY-MM-DD to YYYY-MM-DD\". Call get_training first and take the dates from its",
      "    `plan`, the runs and rides too. When that day has a run or ride beside another workout, put the",
      "    name behind the dates: \"YYYY-MM-DD to YYYY-MM-DD Long run\".",
      "    Put every workout that moves in this one action: all of them move, or none. repeat",
      "    is \"weekly\" only when they mean every week from now on, else \"once\". A workout that is not",
      "    in the action but stands on the new day changes places: say so. A missed workout needs a",
      "    free day. It moves a day in the plan, never a clock time or a workout they did.",
    ] },
    example: { rank: 130, lines: () => [
      '  User: "I can\'t train Monday, do it Tuesday"',
      '  After get_training shows Upper Body on that Monday and no workout on that Tuesday:',
      '  Final: { "kind": "final", "text": "Moved Upper Body to Tuesday.", "actions": [{ "kind": "move_workout", "stringArgs": ["once", "<that Monday> to <that Tuesday>"] }] }',
    ] },
  },
  change_exercises: {
    prompt: { rank: 131, lines: [
      "  change_exercises { name, date, stringArgs: [...changes] } — change the exercises of a planned workout.",
      "    Call get_training first and copy the workout's name and the old exercises from its `plan`.",
      "    A change is \"Old -> New\", \"+ New\" or \"- Old\". Put all of them in one action. date is the day",
      "    they mean. When they mean from now on, leave date out and put \"weekly\" first. When they do not",
      "    say, take the next day that has the workout, not today when `workouts` shows that they did it",
      "    today, and offer every week. For a New that they did not name, pick one from `library` that",
      "    trains the same muscles. It does not change a workout that they have started: there they tap",
      "    Switch or add exercise. When something hurts, make the change they ask for, never say that a",
      "    move is safe for it, and say who can: a doctor or physiotherapist.",
    ] },
    example: { rank: 131, lines: () => [
      '  User: "no goblet squats today, give me something else"',
      '  After get_training shows Full Body A today with Goblet squat:',
      '  Final: { "kind": "final", "text": "Swapped Goblet squat for Dumbbell reverse lunge, today only. Want it every week?", "actions": [{ "kind": "change_exercises", "name": "Full Body A", "date": "<today>", "stringArgs": ["Goblet squat -> Dumbbell reverse lunge"] }] }',
    ] },
  },
  change_runs: {
    prompt: { rank: 133, lines: [
      "  change_runs { stringArgs: [run or ride, ...changes] } — change their four weeks of runs or of rides.",
      "    A change is \"easier YYYY-MM-DD\", \"as planned YYYY-MM-DD\", \"pace 5:30 per km\" (or per mile),",
      "    \"no pace\", \"start YYYY-MM-DD\" for a new plan from that day, or \"stop\". Call get_training first and",
      "    take the days from `running` or `cycling`, as they are now. Easier means no pace goal; an easy",
      "    run has none. The pace is for the steady runs, and only one that they told you. A new plan takes",
      "    the place of the old one; when they named no day, start it next Monday and say so. It has one",
      "    easy, one steady and one long run a week, no distances, and is not for a race: say so when they",
      "    want that. Runs and rides are two actions. For another day use move_workout. When something",
      "    hurts, make a run easier or stop the plan when they ask, but make nothing harder, never say that",
      "    a run is safe for it, and say who can: a doctor or physiotherapist.",
    ] },
    example: { rank: 133, lines: () => [
      '  User: "my legs are dead, make tomorrow\'s run easier"',
      '  After get_training shows a Steady run on that day in `running`:',
      '  Final: { "kind": "final", "text": "Made tomorrow\'s steady run easier.", "actions": [{ "kind": "change_runs", "stringArgs": ["run", "easier <that day>"] }] }',
    ] },
  },
  log_workout: {
    prompt: { rank: 132, lines: [
      "  log_workout { name, date, numericArgs: [minutes, effort, kcal], stringArgs: [at, sport, distance] }",
      "    — a workout that they did, never one that they plan or ask about. at is when it started: leave it",
      "    empty only when it ended just now. When they do not say how long it took, or when it was, ask.",
      "    Put two in the order that they did them. sport is strength, cardio, intervals, mobility or other.",
      "    distance keeps their unit: \"5 km\", \"3 mi\". effort (1 to 10) and kcal are only what they say, else",
      "    0. It holds no sets or weights: those they log on Train.",
    ] },
    example: { rank: 132, lines: () => [
      '  User: "just got back from a 30 min run, 5k"',
      '  Final: { "kind": "final", "text": "Logged your run: 30 minutes, 5 km.", "actions": [{ "kind": "log_workout", "name": "Run", "numericArgs": [30, 0, 0], "stringArgs": ["", "cardio", "5 km"] }] }',
    ] },
  },
  correct_amount: {
    prompt: { rank: 61, lines: [
      "  correct_amount { entryId, items } — a food in a logged meal was more or less than it says. items",
      "    has only the foods that change, named as in the entry, each with its new total in grams. For",
      "    \"half\" or \"two, not one\" work it out from the grams in the entry. Never delete the meal and log",
      "    it again for this, unless they ask for that. A food that is missing in the entry is a log_meal of its",
      "    own, in the same slot. A food that they did not eat is a remove_logged_food.",
    ] },
    example: { rank: 101, lines: () => [
      '  User: "the chicken at lunch was 200 g" (YOUR DAY has that entry with 100 g Chicken breast)',
      '  Final: { "kind": "final", "text": "Corrected the chicken to 200 g.", "actions": [{ "kind": "correct_amount", "entryId": "<the id from YOUR DAY>", "items": [{ "name": "Chicken breast", "grams": 200 }] }] }',
    ] },
  },
  remove_logged_food: {
    prompt: { rank: 62, lines: [
      "  remove_logged_food { entryId, items } — take foods that they did not eat out of a logged meal. items",
      "    has only the foods that go, named as in the entry, with the grams when the entry has that food twice.",
      "    The other foods and the time stay. A food that they ate a part of is a correct_amount. For a food that",
      "    they ate instead, add a log_meal of it in the same slot. If nothing else is in the entry, use",
      "    delete_entry. A food in a meal that is only planned is a remove_slot_item.",
    ] },
    example: { rank: 102, lines: () => [
      '  User: "I didn\'t eat the rice at lunch" (YOUR DAY has that entry with Chicken breast and Rice)',
      '  Final: { "kind": "final", "text": "Took the rice out of your lunch.", "actions": [{ "kind": "remove_logged_food", "entryId": "<the id from YOUR DAY>", "items": [{ "name": "Rice" }] }] }',
    ] },
  },
  mark_eaten: {
    prompt: { rank: 11, lines: [
      "  mark_eaten { date, slot, stringArgs } — you ate a planned meal of YOUR DAY as it is. Use this, never log_meal,",
      "    for \"I ate lunch\" or \"had my dinner\" with no other food or amount. For several meals of a date, put the",
      "    other slots in stringArgs of the one action: breakfast and lunch is meal-1 with [\"meal-2\"].",
      "    When it was from a restaurant or takeaway, or may be another meal, ask what it was.",
      "    Food on top of it is a log_meal with slot \"snack\". When you ate something else instead, or other",
      "    amounts, it is log_meal alone, with \"instead\", also when YOUR DAY shows that meal as eaten.",
      "    mark_not_eaten { date, slot, stringArgs } takes the mark off again.",
    ] },
    example: { rank: 85, lines: (ctx) => [
      '  User: "just had my lunch, and a banana" (YOUR DAY has Meal 2 at 12:30, not eaten yet)',
      `  Final: { "kind": "final", "text": "Marked Meal 2 as eaten and logged one banana, 118 g.", "actions": [{ "kind": "mark_eaten", "date": "${ctx.today}", "slot": "meal-2" }, { "kind": "log_meal", "date": "${ctx.today}", "slot": "snack", "title": "Banana", "items": [{ "name": "banana", "grams": 118 }] }] }`,
    ] },
  },
  mark_not_eaten: {},
  note_meal: {
    prompt: { rank: 12, lines: [
      "  note_meal { entryId or date and slot, stringArgs: [how, note] } — a note on one meal, in their words. Use entryId",
      "    for a meal in the log, and date and slot for a planned one. how is \"add\", \"replace\" (the whole note",
      "    changes) or \"remove\" (all of it, or only the part that you give as note). YOUR DAY shows the note",
      "    that is there. A meal that you log in the same answer has a note of its own in log_meal. A note changes",
      "    no food, amount, rule or plan: when they want one of those, do that. An allergy or a food they do not",
      "    eat never goes only in a note, and you add no words of your own, such as that a food is safe.",
    ] },
    example: { rank: 86, lines: (ctx) => [
      '  User: "add a note to my lunch: too salty" (YOUR DAY has lunch as Meal 2, planned)',
      `  Final: { "kind": "final", "text": "Added a note to Meal 2.", "actions": [{ "kind": "note_meal", "date": "${ctx.today}", "slot": "meal-2", "stringArgs": ["add", "too salty"] }] }`,
    ] },
  },
  set_meal_times: {
    prompt: { rank: 41, lines: [
      "  set_meal_times { stringArgs: [...times] } — the usual time of a meal, every day from now on: \"I always eat",
      "    lunch at 1\", \"dinner at 7 from now on\". Each is \"meal-2 13:00\". Put all of them in one action. \"meal-2",
      "    auto\" goes back to the app's own time. A date that got a time of its own keeps it. It cannot set some",
      "    weekdays only: say so, and offer move_slot for the next one.",
    ] },
    example: { rank: 21, lines: () => [
      '  User: "from now on I have dinner at 7" (YOUR DAY has dinner as Meal 4 at 18:30)',
      '  Final: { "kind": "final", "text": "Set Meal 4 to 19:00, every day.", "actions": [{ "kind": "set_meal_times", "stringArgs": ["meal-4 19:00"] }] }',
    ] },
  },
  set_meal_count: {
    prompt: { rank: 42, lines: [
      "  set_meal_count { numericArgs: [count] } — how many meals their plan has, every day from today on: \"I want",
      "    5 meals a day\", \"I only eat twice a day\". 2 to 6, and a snack counts: 3 meals and a snack is 4. The",
      "    targets of the day stay the same, over more or fewer meals. For one day only, leave a meal out with skip_slot,",
      "    or put a dish in the next free meal with set_slot_meal. It cannot give some weekdays another number:",
      "    say so, and ask which one number they want. Never send them to Settings for this.",
    ] },
    example: { rank: 22, lines: () => [
      '  User: "I want 5 meals a day" (YOUR DAY has 4 meals)',
      '  Final: { "kind": "final", "text": "Set your plan to 5 meals a day. Your targets stay the same.", "actions": [{ "kind": "set_meal_count", "numericArgs": [5] }] }',
    ] },
  },
  set_reminder: {
    prompt: { rank: 126, lines: [
      "  set_reminder { date or weekdays, stringArgs: [text, time] } — their phone reminds them then.",
      "    Only when they ask you to remind them, never as your own idea. text is what they want to",
      "    remember, short and in their own words, with no amount, food or reason that they did not",
      "    say. time is HH:MM on their clock: work out \"in 20 minutes\" from the time now. date is one",
      "    day. One that comes again has weekdays (0 is Sunday) and no date; every day is",
      "    [0,1,2,3,4,5,6]. For every other day, every 2 hours or once a month, say that it can come",
      "    once or on days of the week. When they named no time, ask for it. \"Remind me\" is this one;",
      "    calendar_card is for when they say calendar. To change one that is in THEIR REMINDERS, add its",
      "    id as entryId and send all of it, as it is after the change, with its weekdays. One day of one",
      "    that comes again cannot change or be left out: say so.",
    ] },
    example: { rank: 126, lines: (ctx) => [
      '  User: "remind me to take the chicken out at 5"',
      `  Final: { "kind": "final", "text": "I'll remind you today at 5:00 pm.", "actions": [{ "kind": "set_reminder", "date": "${ctx.today}", "stringArgs": ["Take the chicken out", "17:00"] }] }`,
      '  User: "remind me to stretch every weekday at 8 am"',
      '  Final: { "kind": "final", "text": "I\'ll remind you every weekday at 8:00 am.", "actions": [{ "kind": "set_reminder", "weekdays": [1, 2, 3, 4, 5], "stringArgs": ["Stretch", "08:00"] }] }',
      '  User: "make that 9" (its id is in THEIR REMINDERS)',
      '  Final: { "kind": "final", "text": "I\'ll remind you every weekday at 9:00 am.", "actions": [{ "kind": "set_reminder", "entryId": "<its id>", "weekdays": [1, 2, 3, 4, 5], "stringArgs": ["Stretch", "09:00"] }] }',
    ] },
  },
  delete_reminder: {
    prompt: { rank: 127, lines: [
      "  delete_reminder { stringArgs: [ids] } — takes reminders away, only when they ask for it. The",
      "    ids are in THEIR REMINDERS above, 8 in one action at most; never invent one. When you",
      "    cannot tell which one they mean, ask.",
    ] },
    example: { rank: 127, lines: () => [
      '  User: "stop reminding me to stretch"',
      '  Final: { "kind": "final", "text": "I deleted your reminder.", "actions": [{ "kind": "delete_reminder", "stringArgs": ["<its id from THEIR REMINDERS>"] }] }',
    ] },
  },
};
