// Every screen, sheet and state in the prototype. The build fails when one is missing, unreachable or undrawn.
// id | kind | title | where it lives in the app | features ("-" when features.md has none) | what leads the screen (never the same twice)
const table = {
today: `
today|screen|Today|app/page.tsx, today/DayCard|F-001 F-003 F-016 F-059|The calories left, as tall as a thumb
today-more|sheet|More|jados/Today more sheet|F-016 F-036|Your day settings as a plain index
day-overview|screen|Your day in numbers|today/DayCard overview face|F-005 F-060|Three macro columns filling a black panel
day-calendar|screen|Month calendar|today/DayCard calendar face|F-016|A full month of dates, eaten days filled black
nutrients|screen|Everything you ate|today nutrient breakdown|F-059 F-060|A long table of nutrients with straight bars
meal|screen|Chicken rice bowl|today/MealCard, meal detail|F-006 F-015 F-004|The meal photo, edge to edge
meal-edit|sheet|Change this meal|today/EditSlotSheet|F-009 F-030|Portion sizes picked like shoe sizes
meal-swap|sheet|Swap lunch|today/SwapSheet|F-007 F-020|Three meals side by side, each with its calorie change
meal-plan|screen|Plan this meal|PlanSheet|F-003 F-063|What you feel like eating, typed large
meal-note|sheet|Add a note|today notes|F-030|One large text field
meal-time|sheet|When will you eat?|today/TimeWheel|F-009|A tall time wheel
meal-clear|sheet|Clear this meal?|today clear slot|F-030|One question, two answers
food-detail|screen|Chicken breast|foods/FoodDetail|F-015 F-078|A single food cut-out on a shelf
meal-order|screen|Meal times|today/MealOrder, shift times|F-009 F-010|A clock column with meals beside it
rebalance|screen|Rebalance the day|today/Rebalance|F-014|Before and after calories in two columns
day-done|screen|Day complete|today/DayComplete|F-006|The day's photos as one full-screen mosaic
share-day|sheet|Share your day|today/ShareSummary|F-037|The card that gets shared, at real size
duplicate|sheet|Looks like the same meal|today/DuplicateEntry|F-074|Two entries face to face
floor-day|screen|Quick meals day|DayTypeMenu, today/FloorDay|F-008 F-011 F-090|The one number that matters today: protein
gut|screen|Gut check-in|today/GutCheckin|F-031|Five plain answers as tall bars to tap
yesterday|sheet|Same as yesterday|today same as yesterday|F-027|Yesterday's plates in a row
week|screen|Your week|app/week|F-036|Seven day rows with a bar for each
week-share|sheet|Share your week|week share|F-037|The week as a single poster
trends|screen|Weekly trends|today/WeeklyTrends|F-084 F-085|Four weeks of columns
companion|screen|Sprout|today/care (switched off in the app)|-|Sprout, large, on ice
companion-shop|screen|Sprout's closet|today/care shop (switched off in the app)|-|Hats and glasses on a shelf
awards|screen|Awards|today/care awards|-|Six medals, the newest one on yellow
streak|sheet|Twelve days in a row|today streak|-|The number twelve
activity-check|sheet|Was that a workout?|today/ActivityCheck|F-011|The activity we spotted, as a question
tour|screen|A quick tour|app tour|-|Sprout pointing at one thing at a time
install|sheet|Add JADOS to your phone|install prompt|F-034|Two steps, numbered
needs-targets|state|Set up your targets|today empty targets|F-012 F-013|A blank where the number goes, and one question`,
recipes: `
recipes|screen|Recipes|foods#recipes hub|F-063|A mosaic of dish photos in different sizes
recipe-search|screen|Find a recipe|recipes search and filters|F-063 F-095|A search field with results as wide photo strips
recipe-filters|sheet|Filter recipes|recipes filters|F-063|Minutes as one long row of numbers
recipe-none|state|No exact match|recipes closest results|F-063|The three closest recipes, ranked
recipe|template|Recipe|recipes detail|F-063 F-078|Photo or ingredients on a shelf, then the name in large type
recipe-ingredients|template|Ingredients|recipes ingredients|F-063|Amounts in a big left column
recipe-nutrition|template|Per serving|recipes nutrition and evidence|F-059 F-078|Calories per serving over a black macro panel
recipe-portion|template|Set your portion|RecipePlanFlow|F-015 F-063|Your share of the pan in grams
recipe-swap|template|Swap an ingredient|recipes ingredient swap|F-162|The ingredient crossed out, replacements below
recipe-plan|template|Add to your plan|recipes put in a meal|F-063 F-159|Seven days and five meals to choose from
recipe-planned|template|Added to your plan|recipes added state|F-159|What was added to the list
cook|template|Cook mode|recipes/CookMode|F-161|One step in very large type
cook-timer|template|Step timer|recipes step timer|F-161|Minutes and seconds filling a black screen
cook-done|template|Ready to eat|recipes eaten confirm|F-161 F-006|The finished plate and how much you had
recipe-own|screen|Write your own recipe|recipes editor|F-063 F-025|A recipe card you type straight into
recipe-own-saved|screen|Your recipes|recipes draft list|F-063|Your recipe at the top of your own list
recipe-import|screen|Bring in a recipe|recipes import|F-063 F-105|Three ways in: link, file or photo
recipe-import-check|screen|Check what we read|recipes import preview|F-073|The original words beside what we understood
menu-picks|screen|Eating out|recipes menu picks|F-063|Menu lines with the best fit marked
recipe-saved|screen|Saved recipes|recipes saved|F-064|Saved dishes as a stack of wide covers
recipe-adapt|screen|Make it fit you|recipes adapt a community recipe|F-095|Their version and yours, line by line
pantry-cook|screen|Cook what you have|shop/pantry cook|F-063|Your ingredients on top, matching dishes below`,
log: `
log|screen|Log food|app/log|F-026 F-027|A big search field with six ways to log
log-search|screen|Search foods|log search|F-024 F-055|Rows of food cut-outs with a plus on each
log-portion|screen|How much?|log portion|F-015 F-058|An amount typed on a large keypad
log-build|screen|Build a meal|log build a meal|F-025|A plate list that grows, with the total on top
log-again|screen|Log it again|log recents|F-027 F-064|Past meals grouped by the day you ate them
scan|screen|Scan a barcode|app/scan|F-062|The camera view with a straight scan line
scan-found|sheet|Greek yogurt|scan result|F-052 F-054|The product, its label and one button
scan-missing|state|We don't know this one|scan not found|F-052|The barcode number and two ways on
photo-plate|screen|Photo of your plate|log plate photo|F-069|A live plate photo behind the shutter
photo-label|screen|Photo of a label|log label photo|F-068|A frame for the nutrition label
voice|screen|Say what you ate|log voice|F-067|Your words appearing as you speak
describe|screen|Type what you ate|log typed description|F-066|A blank page and the keyboard
check-log|screen|Check this first|log confirm draft|F-073 F-074 F-029|Each guess with its amount, ready to correct
logged|sheet|Logged|log committed|F-124|What changed, in one number
water|screen|Water|today water|F-028 F-065|An ice panel that fills as you add cups
weight|screen|Log your weight|body weight log|F-032 F-017|Your weight on a ruler you slide
foods|screen|Your foods|app/foods|F-021 F-139|Favored foods on two long shelves
foods-avoid|screen|Foods you avoid|foods avoid|F-021 F-018 F-019|Crossed out names in large type
food-add|screen|Add a food|foods add|F-022|Pick from the catalogue or type a label
food-label|screen|Type in a label|foods own label|F-022 F-053|A nutrition label you fill in
food-groups|screen|Food groups|foods groups and notes|F-030|Groups as tall drawers with a count on each
food-rules|screen|Food rules|foods rules|F-076 F-077|Your rules, written as sentences
food-rule-add|sheet|Add a rule|foods custom rule|F-076|A sentence with gaps to fill
food-review|screen|Check these foods|foods rule review|F-078|One food at a time, allow or avoid
food-impact|screen|Meals this changes|AvoidImpact|F-018 F-021|Future meals that hold the food you just avoided
tastes|screen|Cuisines you like|foods cuisines and taste|-|Cuisine names at different sizes
open-world|screen|Try more foods|foods open-world invitation|F-139|A crowded shelf of foods you have not tried`,
shop: `
shop|screen|Shop|app/shop list|F-159|Products on a two-column shelf
shop-build-budget|screen|Set a budget|shopping/build BuildFlow budget|F-159|One dollar figure you nudge up and down
shop-build|screen|Build my list|shop build list|F-159|The days to shop for and what they need
shop-build-meals|screen|Meals for these days|shopping/build BuildFlow meals|F-159|Suggested meals to keep or skip
shop-build-stores|screen|Where will you shop?|shopping/build BuildFlow stores|F-159|The list's name and its stores
shop-preview|screen|Before you accept|ShoppingPreview|F-159|Groceries to add, and one meal still empty
shop-customize|screen|Change the plan|shopping/PlanSheet|F-159|Days across, meals down, tap to include
shop-add|sheet|Add to your list|shop quick add|F-159|One line to type and quick picks under it
shop-pick|screen|Pick from your foods|shop pick from foods|F-159|A dense grid of cut-outs to tap
shop-item|screen|Salmon fillet|shop line detail|F-159|One product, large, with need against have
shop-walk|screen|In the store|shop/ShopMode|F-159|The next aisle and its items in giant type
shop-done|screen|Shopping done|shop done|F-159|The receipt
shop-sections|screen|Aisle order|shop section order|F-159|Aisles in the order you walk them
shop-lists|screen|Saved lists|shop saved lists|F-159|Lists as stacked paper tabs
shop-share|sheet|Share your list|shop share and copy|F-159|The list as plain text
shop-budget|screen|Budget|shop budget sheet|F-159|Spent against budget in one wide bar
shop-prices|screen|Prices|shop price mode|F-159|Price per unit, cheapest first
shop-plan|screen|Plan the week|shop plan tab|F-003 F-036|Seven dinners as a photo ladder
shop-batch|screen|Batch prep|shop batch prep|F-163|One cook, four boxes
pantry|screen|Pantry|shop pantry tab|F-159|Shelves with what is running low first
pantry-snap|screen|Photograph your pantry|shop pantry snap|F-147|The camera pointed at a shelf
pantry-check|screen|Is this right?|shop pantry confirm|F-073|Foods we saw, each with a yes or no
stores|screen|Stores|shop stores tab|F-159|The same basket priced at three stores
stores-near|screen|Stores near you|shop stores near ZIP|F-159|A ZIP code and a list by distance
store-handoff|screen|Send to a store|shop retailer handoff|F-159|A clear promise: no order is placed
lunch-near|screen|Lunch nearby|shop nearby lunch|F-095|Places by walking minutes
recall|state|Recall notice|shop recall report|F-078|The recalled product and what to do
shop-empty|state|Nothing on your list|shop empty|F-159|An empty shelf`,
train: `
train|screen|Train|app/train|F-011|Today's workout as a full-height photo
train-routines|screen|Your routines|train routines|-|Routines as numbered cards you can start
train-runs|screen|Runs and rides|train runs and rides|-|This week's miles and a day strip
train-history|screen|History|train history|F-082|Sessions on a dated line
session-review|screen|Lower body, Tuesday|training/SessionReview|-|A saved workout with one number in doubt
programs|screen|Programs|train program library|-|Program covers, one per row
program|screen|Dumbbell strength|train program detail|-|Six weeks laid out as a grid
program-build|screen|Build a program|train program builder|-|A week you fill in day by day
program-review|screen|Review your program|training/ProgramBuilder review|-|The finished week, each day movable
routine|screen|Lower body|train routine detail|-|Exercise photos in a running order
routine-edit|screen|Edit routine|train routine editor|-|Sets and reps in an editable table
exercise|screen|How to do a goblet squat|train how to|-|A looping clip with three cues
exercise-switch|sheet|Switch exercise|train switch exercise|-|Two photos: what you have, what you could do
lift|screen|Goblet squat, set 3|train live lift|-|The weight and reps you are about to log
lift-rest|screen|Rest|train rest timer|-|A countdown on ice
lift-effort|sheet|How hard was that?|train effort|-|Ten numbers in a row
lift-finish|screen|Workout done|train finish|-|Total weight lifted, on yellow
run|screen|Easy run|train live run|-|Distance, larger than anything else
run-paused|screen|Paused|train live run paused|-|The paused time and two choices
run-finish|screen|Run saved|train run finish|-|Splits, mile by mile
run-log|screen|Log a run or ride|train log form|-|A form that reads like a sentence
intervals|screen|Intervals|train interval timer|-|The current interval filling the screen
endurance|screen|10K plan|train endurance plan|-|Weekly miles as rising columns
routes|screen|Your routes|train private routes|-|Routes listed by distance and climb
route-import|screen|Import a route|train import preview|-|The file and what we found in it
activity-share|sheet|Share this activity|train activity sharing|-|What people will see, field by field
nutrition-review|screen|Food and training|train nutrition review|F-085|What you burned beside what you ate
coach-corner|screen|Your coach|train coach corner|-|The coach's latest note, quoted large
coach-note|screen|Record a note|train record a note|-|The length of your recording
coach-invite|screen|Join as a client|train accept invite|-|Who is inviting you and what they will see
gear|screen|What you need|train what you need|-|A short packing list
music|sheet|Workout music|train music|-|The playing track and its tempo`,
community: `
community|screen|Community|app/community|-|The club's miles, by name
community-join|screen|Join the community|community opt-in|-|Three facts about who sees what
community-age|screen|Confirm your age|social/OptInSheet|-|A birth date in three tall fields
community-setup|screen|Your handle|community profile setup|-|Your handle, typed large
community-tribe|screen|Choose your tribe|social/OptInSheet|-|Tribe names stacked in large type
feed|screen|For you|community feed|-|Full-bleed posts, one at a time
following|screen|Following|community following|-|People first, their posts beside them
discover|screen|Discover|community discover|-|Topics and people in an uneven grid
clubs|screen|Clubs|community clubs|-|Clubs with their next meet-up time
club|screen|Harbor Run Club|community club detail|-|The next run: day, time and place
club-new|screen|Start a club|community create club|-|The club's name as you type it
challenge|screen|40 miles in December|community challenge|-|Your miles against the goal
post|screen|Priya's stretch|community post detail|-|One post with the conversation under it
comments|sheet|Comments|community comments|-|Replies in threads
post-new|screen|New post|community create post|-|A photo and its caption
messages|screen|Messages|community messages|-|Conversations with the last line of each
chat|screen|Maya|community message thread|-|A conversation between two people
message-settings|screen|Who can message you|community DM preferences|-|Three choices, one selected
profile|screen|Theo|community profile|-|Someone's month in three figures
profile-you|screen|Your profile|community own profile|-|What others see when they look you up
saved-posts|screen|Saved posts|community saved posts|-|Small square photos, three across
report|sheet|Report this post|community report|-|Five reasons to choose from
invite|sheet|Invite a friend|community invite|-|A code to read aloud
community-empty|state|Quiet in here|community empty|-|An empty feed and three people to follow
community-learn|screen|Learn on your own|social/PrivateLearningView|-|Guides to read without joining`,
you: `
dash|screen|Dash|app/coach|F-093 F-128 F-150 F-151 F-153|A question and an answer with a picture
dash-overlay|sheet|Ask from here|dock/ChatOverlay|F-093|A short chat over the screen you were on
dash-ask|sheet|Ask Dash about this|jados/AskDash|F-093|The meal you are asking about, pinned to the question
dash-look|screen|Choose a look|dash/DashPicker|-|One companion, large, with the others below
dash-action|screen|Dash suggests a change|coach action card|F-119 F-129 F-136 F-137 F-149 F-152|The change, before you agree to it
dash-done|state|Changed, with undo|coach undo|F-119|What changed, with Undo
dash-history|screen|Past chats|coach conversation list|F-155 F-156|Questions you asked, in your own words
dash-voice|screen|Talk to Dash|coach voice|F-131 F-154|Live words on black
dash-attach|sheet|Add to your question|coach attachments|F-147 F-148|Four things you can attach
weekly-review|screen|Weekly review|coach weekly review|F-160|A short letter about your week
target-proposal|screen|A new target|coach target proposal|F-087 F-088|Old number, new number
body|screen|Body|app/body|F-082|Weight, sleep and recovery as three panels
body-weight|screen|Weight trend|body weight trend|F-084 F-091|Weekly averages as a ladder of numbers
body-sleep|screen|Sleep and recovery|body sleep|F-080|Hours slept over a night photo
sleep-log|sheet|Log last night|body log last night|-|Bedtime and wake time
exercise-log|screen|Activity|body exercise log|F-079|Active minutes by day
burn|screen|What you burn|body burn estimate|F-085 F-086|An equation in plain words
sources|screen|Connected apps|body sources|F-079 F-080 F-083|Each source and when it last sent data
shortcut|screen|Connect Apple Health|body connect Shortcut|F-079|Four numbered steps
account|screen|Account|app/settings|F-132|Your targets, then a short index
account-profile|screen|Your details|settings profile|F-133|Your details as editable lines
targets|screen|Daily targets|settings targets|F-012 F-014 F-089|Four targets you can change by hand
target-mode|sheet|Grams or percent|settings target mode|F-089|The same day shown both ways
auto-targets|screen|Targets that adjust|body/LiquidDynamicCard|F-086 F-087|Why today's number moved, line by line
schedule|screen|Meals and reminders|settings schedule|F-009|A day strip with your meals on it
calendar-feed|screen|Calendar link|settings calendar feed|F-033|A link to copy
connections|screen|AI apps|settings AI connectors|F-041 F-047|Apps with a key each
token|sheet|Your new key|settings tokens|F-047|The key, shown once
export|screen|Download your data|settings export|F-061|Files with their sizes
processors|screen|Who handles your data|settings processors|F-118|Companies, and what each one gets
feedback|screen|Send feedback|settings feedback|-|A letter to us
delete|screen|Delete your account|settings delete|F-044|What goes, listed plainly
privacy|screen|Privacy|app/privacy|F-140|Short answers to real questions
sign-out|sheet|Sign out?|settings sign out|F-043|What stays on this phone`,
start: `
sign-in|screen|Sign in|app/sign-in|F-043|The name JADOS over a full plate
sign-in-code|screen|Check your email|sign-in code|F-043|Six boxes for six digits
sign-in-password|screen|Use your password|sign-in password|F-043|Two fields, nothing else
sign-up|screen|Create your account|SignInCodeForm sign-up|F-043|An email field under a table of food
ob-start|screen|Welcome|onboarding opener|F-133|One promise over a shelf of food
ob-guide|screen|Hi, I'm Dash|jados/FirstRun|F-133|Dash and a checklist of four things
ob-goal|screen|What are you after?|Onboarding goal step|F-012 F-133|Four goals in large type
ob-facts|screen|About you|onboarding facts|F-133|Height and weight as large steppers
ob-minor|state|JADOS is for adults|onboarding under-18 stop|F-133|A kind no, and where to go
ob-pace|screen|Choose a pace|onboarding pace|F-133|Three paces compared in one table
ob-activity|screen|How much do you move?|Onboarding WeekBeat|F-011 F-133|Your training days as a row of seven
ob-day|screen|Your day|onboarding day and schedule|F-133|Wake, train and sleep on one line
ob-rules|screen|Anything you can't eat?|onboarding food rules|F-076 F-133|Allergies as large toggles
ob-safety|screen|A few health questions|onboarding safety round|F-096|One yes or no question at a time
ob-skip|screen|Foods to skip|onboarding foods to skip|F-021|Cut-outs that fade when you tap them
ob-cuisines|screen|What do you like to cook?|onboarding cuisines|F-133|Dish photos to choose between
ob-foods|screen|Pick foods you like|onboarding foods you like|F-021|A moving shelf with a running count
ob-plan|screen|Check your plan|Onboarding plan step|F-012 F-133|Training day and rest day calories, side by side
ob-devices|screen|Connect a device|onboarding devices|F-079 F-080|Two devices or none
ob-building|state|Building your plan|onboarding building|F-123|Three lines ticking off
ob-reveal|screen|Your first day|onboarding plan reveal|F-132|Tomorrow's plates and the target
offline|state|You're offline|offline state|F-040|What still works
loading|state|Loading|loading state|F-123|The page's own shape in grey
error|state|That didn't load|error, global-error|F-122|What happened and Try again
not-found|state|Page not found|not-found|-|A wrong turn and the way home`,
};
export const manifest = Object.entries(table).flatMap(([area, t]) => t.trim().split("\n").map((l) => {
  const [id, kind, title, source, features, lead] = l.split("|");
  return { id, area, kind, title, source, features: features === "-" ? [] : features.split(" "), lead };
}));
// Features with nothing to see (data, security, operations, an outside app) or not built in the app yet (F-109 to F-116).
export const noScreen = "F-002 F-023 F-035 F-038 F-039 F-042 F-045 F-046 F-048 F-049 F-050 F-051 F-056 F-057 F-070 F-071 F-072 F-075 F-081 F-092 F-094 F-097 F-098 F-099 F-100 F-101 F-102 F-103 F-104 F-106 F-107 F-108 F-109 F-110 F-111 F-112 F-113 F-114 F-115 F-116 F-117 F-120 F-121 F-125 F-126 F-127 F-130 F-134 F-135 F-138 F-141 F-142 F-143 F-144 F-145 F-146 F-157 F-158".split(" ");
