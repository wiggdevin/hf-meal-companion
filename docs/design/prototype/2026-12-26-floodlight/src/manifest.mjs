// Every screen, sheet and state in the prototype. The build fails when one is missing, unreachable or undrawn.
// What leads a screen is written beside its drawing: `lead` in src/areas/*.mjs, never the same twice.
// id | kind | title | where it lives in the app | features ("-" when features.md has none)
const table = {
today: `
today|screen|Today|app/page.tsx, today/DayCard|F-001 F-003 F-016 F-059
today-more|sheet|More|jados/Today more sheet|F-016 F-036
day-overview|screen|Your day in numbers|today/DayCard overview face|F-005 F-060
day-calendar|screen|Month calendar|today/DayCard calendar face|F-016
nutrients|screen|Everything you ate|today nutrient breakdown|F-059 F-060
meal|screen|Chicken rice bowl|today/MealCard, meal detail|F-006 F-015 F-004
meal-edit|sheet|Change this meal|today/EditSlotSheet|F-009 F-030
meal-swap|sheet|Swap lunch|today/SwapSheet|F-007 F-020
meal-plan|screen|Plan this meal|PlanSheet|F-003 F-063
meal-note|sheet|Add a note|today notes|F-030
meal-time|sheet|When will you eat?|today/TimeWheel|F-009
meal-clear|sheet|Clear this meal?|today clear slot|F-030
food-detail|screen|Chicken breast|foods/FoodDetail|F-015 F-078
meal-order|screen|Meal times|today/MealOrder, shift times|F-009 F-010
rebalance|screen|Rebalance the day|today/Rebalance|F-014
day-done|screen|Day complete|today/DayComplete|F-006
share-day|sheet|Share your day|today/ShareSummary|F-037
duplicate|sheet|Looks like the same meal|today/DuplicateEntry|F-074
floor-day|screen|Quick meals day|DayTypeMenu, today/FloorDay|F-008 F-011 F-090
gut|screen|Gut check-in|today/GutCheckin|F-031
yesterday|sheet|Same as yesterday|today same as yesterday|F-027
week|screen|Your week|app/week|F-036
week-share|sheet|Share your week|week share|F-037
trends|screen|Weekly trends|today/WeeklyTrends|F-084 F-085
companion|screen|Sprout|today/care (switched off in the app)|-
companion-shop|screen|Sprout's closet|today/care shop (switched off in the app)|-
awards|screen|Awards|today/care awards|-
streak|sheet|Twelve days in a row|today streak|-
activity-check|sheet|Was that a workout?|today/ActivityCheck|F-011
tour|screen|A quick tour|app tour|-
install|sheet|Add JADOS to your phone|install prompt|F-034
needs-targets|state|Set up your targets|today empty targets|F-012 F-013`,
recipes: `
recipes|screen|Recipes|foods#recipes hub|F-063
recipe-search|screen|Find a recipe|recipes search and filters|F-063 F-095
recipe-filters|sheet|Filter recipes|recipes filters|F-063
recipe-none|state|No exact match|recipes closest results|F-063
recipe|template|Recipe|recipes detail|F-063 F-078
recipe-ingredients|template|Ingredients|recipes ingredients|F-063
recipe-nutrition|template|Per serving|recipes nutrition and evidence|F-059 F-078
recipe-portion|template|Set your portion|RecipePlanFlow|F-015 F-063
recipe-swap|template|Swap an ingredient|recipes ingredient swap|F-162
recipe-plan|template|Add to your plan|recipes put in a meal|F-063 F-159
recipe-planned|template|Added to your plan|recipes added state|F-159
cook|template|Cook mode|recipes/CookMode|F-161
cook-timer|template|Step timer|recipes step timer|F-161
cook-done|template|Ready to eat|recipes eaten confirm|F-161 F-006
recipe-own|screen|Write your own recipe|recipes editor|F-063 F-025
recipe-own-saved|screen|Your recipes|recipes draft list|F-063
recipe-import|screen|Bring in a recipe|recipes import|F-063 F-105
recipe-import-check|screen|Check what we read|recipes import preview|F-073
menu-picks|screen|Eating out|recipes menu picks|F-063
recipe-saved|screen|Saved recipes|recipes saved|F-064
recipe-adapt|screen|Make it fit you|recipes adapt a community recipe|F-095
pantry-cook|screen|Cook what you have|shop/pantry cook|F-063`,
log: `
log|screen|Log food|app/log|F-026 F-027
log-search|screen|Search foods|log search|F-024 F-055
log-portion|screen|How much?|log portion|F-015 F-058
log-build|screen|Build a meal|log build a meal|F-025
log-again|screen|Log it again|log recents|F-027 F-064
scan|screen|Scan a barcode|app/scan|F-062
scan-found|sheet|Greek yogurt|scan result|F-052 F-054
scan-missing|state|We don't know this one|scan not found|F-052
photo-plate|screen|Photo of your plate|log plate photo|F-069
photo-label|screen|Photo of a label|log label photo|F-068
voice|screen|Say what you ate|log voice|F-067
describe|screen|Type what you ate|log typed description|F-066
check-log|screen|Check this first|log confirm draft|F-073 F-074 F-029
logged|sheet|Logged|log committed|F-124
water|screen|Water|today water|F-028 F-065
weight|screen|Log your weight|body weight log|F-032 F-017
foods|screen|Your foods|app/foods|F-021 F-139
foods-avoid|screen|Foods you avoid|foods avoid|F-021 F-018 F-019
food-add|screen|Add a food|foods add|F-022
food-label|screen|Type in a label|foods own label|F-022 F-053
food-groups|screen|Food groups|foods groups and notes|F-030
food-rules|screen|Food rules|foods rules|F-076 F-077
food-rule-add|sheet|Add a rule|foods custom rule|F-076
food-review|screen|Check these foods|foods rule review|F-078
food-impact|screen|Meals this changes|AvoidImpact|F-018 F-021
tastes|screen|Cuisines you like|foods cuisines and taste|-
open-world|screen|Try more foods|foods open-world invitation|F-139`,
shop: `
shop|screen|Shop|app/shop list|F-159
shop-build-budget|screen|Set a budget|shopping/build BuildFlow budget|F-159
shop-build|screen|Build my list|shop build list|F-159
shop-build-meals|screen|Meals for these days|shopping/build BuildFlow meals|F-159
shop-build-stores|screen|Where will you shop?|shopping/build BuildFlow stores|F-159
shop-preview|screen|Before you accept|ShoppingPreview|F-159
shop-customize|screen|Change the plan|shopping/PlanSheet|F-159
shop-add|sheet|Add to your list|shop quick add|F-159
shop-pick|screen|Pick from your foods|shop pick from foods|F-159
shop-item|screen|Salmon fillet|shop line detail|F-159
shop-walk|screen|In the store|shop/ShopMode|F-159
shop-done|screen|Shopping done|shop done|F-159
shop-sections|screen|Aisle order|shop section order|F-159
shop-lists|screen|Saved lists|shop saved lists|F-159
shop-share|sheet|Share your list|shop share and copy|F-159
shop-budget|screen|Budget|shop budget sheet|F-159
shop-prices|screen|Prices|shop price mode|F-159
shop-plan|screen|Plan the week|shop plan tab|F-003 F-036
shop-batch|screen|Batch prep|shop batch prep|F-163
pantry|screen|Pantry|shop pantry tab|F-159
pantry-snap|screen|Photograph your pantry|shop pantry snap|F-147
pantry-check|screen|Is this right?|shop pantry confirm|F-073
stores|screen|Stores|shop stores tab|F-159
stores-near|screen|Stores near you|shop stores near ZIP|F-159
store-handoff|screen|Send to a store|shop retailer handoff|F-159
lunch-near|screen|Lunch nearby|shop nearby lunch|F-095
recall|state|Recall notice|shop recall report|F-078
shop-empty|state|Nothing on your list|shop empty|F-159`,
train: `
train|screen|Train|app/train|F-011
train-routines|screen|Your routines|train routines|-
train-runs|screen|Runs and rides|train runs and rides|-
train-history|screen|History|train history|F-082
session-review|screen|Lower body, Tuesday|training/SessionReview|-
programs|screen|Programs|train program library|-
program|screen|Dumbbell strength|train program detail|-
program-build|screen|Build a program|train program builder|-
program-review|screen|Review your program|training/ProgramBuilder review|-
routine|screen|Lower body|train routine detail|-
routine-edit|screen|Edit routine|train routine editor|-
exercise|screen|How to do a goblet squat|train how to|-
exercise-switch|sheet|Switch exercise|train switch exercise|-
lift|screen|Goblet squat, set 3|train live lift|-
lift-rest|screen|Rest|train rest timer|-
lift-effort|sheet|How hard was that?|train effort|-
lift-finish|screen|Workout done|train finish|-
run|screen|Easy run|train live run|-
run-paused|screen|Paused|train live run paused|-
run-finish|screen|Run saved|train run finish|-
run-log|screen|Log a run or ride|train log form|-
intervals|screen|Intervals|train interval timer|-
endurance|screen|10K plan|train endurance plan|-
routes|screen|Your routes|train private routes|-
route-import|screen|Import a route|train import preview|-
activity-share|sheet|Share this activity|train activity sharing|-
nutrition-review|screen|Food and training|train nutrition review|F-085
coach-corner|screen|Your coach|train coach corner|-
coach-note|screen|Record a note|train record a note|-
coach-invite|screen|Join as a client|train accept invite|-
gear|screen|What you need|train what you need|-
music|sheet|Workout music|train music|-`,
community: `
community|screen|Community|app/community|-
community-join|screen|Join the community|community opt-in|-
community-age|screen|Confirm your age|social/OptInSheet|-
community-setup|screen|Your handle|community profile setup|-
community-tribe|screen|Choose your tribe|social/OptInSheet|-
feed|screen|For you|community feed|-
following|screen|Following|community following|-
discover|screen|Discover|community discover|-
clubs|screen|Clubs|community clubs|-
club|screen|Harbor Run Club|community club detail|-
club-new|screen|Start a club|community create club|-
challenge|screen|40 miles in December|community challenge|-
post|screen|Priya's stretch|community post detail|-
comments|sheet|Comments|community comments|-
post-new|screen|New post|community create post|-
messages|screen|Messages|community messages|-
chat|screen|Maya|community message thread|-
message-settings|screen|Who can message you|community DM preferences|-
profile|screen|Theo|community profile|-
profile-you|screen|Your profile|community own profile|-
saved-posts|screen|Saved posts|community saved posts|-
report|sheet|Report this post|community report|-
invite|sheet|Invite a friend|community invite|-
community-empty|state|Quiet in here|community empty|-
community-learn|screen|Learn on your own|social/PrivateLearningView|-`,
you: `
dash|screen|Dash|app/coach|F-093 F-128 F-150 F-151 F-153
dash-overlay|sheet|Ask from here|dock/ChatOverlay|F-093
dash-ask|sheet|Ask Dash about this|jados/AskDash|F-093
dash-look|screen|Choose a look|dash/DashPicker|-
dash-action|screen|Dash suggests a change|coach action card|F-119 F-129 F-136 F-137 F-149 F-152
dash-done|state|Changed, with undo|coach undo|F-119
dash-history|screen|Past chats|coach conversation list|F-155 F-156
dash-voice|screen|Talk to Dash|coach voice|F-131 F-154
dash-attach|sheet|Add to your question|coach attachments|F-147 F-148
weekly-review|screen|Weekly review|coach weekly review|F-160
target-proposal|screen|A new target|coach target proposal|F-087 F-088
body|screen|Body|app/body|F-082
body-weight|screen|Weight trend|body weight trend|F-084 F-091
body-sleep|screen|Sleep and recovery|body sleep|F-080
sleep-log|sheet|Log last night|body log last night|-
exercise-log|screen|Activity|body exercise log|F-079
burn|screen|What you burn|body burn estimate|F-085 F-086
sources|screen|Connected apps|body sources|F-079 F-080 F-083
shortcut|screen|Connect Apple Health|body connect Shortcut|F-079
account|screen|Account|app/settings|F-132
account-profile|screen|Your details|settings profile|F-133
targets|screen|Daily targets|settings targets|F-012 F-014 F-089
target-mode|sheet|Grams or percent|settings target mode|F-089
auto-targets|screen|Targets that adjust|body/LiquidDynamicCard|F-086 F-087
schedule|screen|Meals and reminders|settings schedule|F-009
calendar-feed|screen|Calendar link|settings calendar feed|F-033
connections|screen|AI apps|settings AI connectors|F-041 F-047
token|sheet|Your new key|settings tokens|F-047
export|screen|Download your data|settings export|F-061
processors|screen|Who handles your data|settings processors|F-118
feedback|screen|Send feedback|settings feedback|-
delete|screen|Delete your account|settings delete|F-044
privacy|screen|Privacy|app/privacy|F-140
sign-out|sheet|Sign out?|settings sign out|F-043`,
start: `
sign-in|screen|Sign in|app/sign-in|F-043
sign-in-code|screen|Check your email|sign-in code|F-043
sign-in-password|screen|Use your password|sign-in password|F-043
sign-up|screen|Create your account|SignInCodeForm sign-up|F-043
ob-start|screen|Welcome|onboarding opener|F-133
ob-guide|screen|Hi, I'm Dash|jados/FirstRun|F-133
ob-goal|screen|What are you after?|Onboarding goal step|F-012 F-133
ob-facts|screen|About you|onboarding facts|F-133
ob-minor|state|JADOS is for adults|onboarding under-18 stop|F-133
ob-pace|screen|Choose a pace|onboarding pace|F-133
ob-activity|screen|How much do you move?|Onboarding WeekBeat|F-011 F-133
ob-day|screen|Your day|onboarding day and schedule|F-133
ob-rules|screen|Anything you can't eat?|onboarding food rules|F-076 F-133
ob-safety|screen|A few health questions|onboarding safety round|F-096
ob-skip|screen|Foods to skip|onboarding foods to skip|F-021
ob-cuisines|screen|What do you like to cook?|onboarding cuisines|F-133
ob-foods|screen|Pick foods you like|onboarding foods you like|F-021
ob-plan|screen|Check your plan|Onboarding plan step|F-012 F-133
ob-devices|screen|Connect a device|onboarding devices|F-079 F-080
ob-building|state|Building your plan|onboarding building|F-123
ob-reveal|screen|Your first day|onboarding plan reveal|F-132
offline|state|You're offline|offline state|F-040
loading|state|Loading|loading state|F-123
error|state|That didn't load|error, global-error|F-122
not-found|state|Page not found|not-found|-`,
};
export const manifest = Object.entries(table).flatMap(([area, t]) => t.trim().split("\n").map((l) => {
  const [id, kind, title, source, features] = l.split("|");
  return { id, area, kind, title, source, features: features === "-" ? [] : features.split(" ") };
}));
// Features with nothing to see (data, security, operations, an outside app) or not built in the app yet (F-109 to F-116).
export const noScreen = "F-002 F-023 F-035 F-038 F-039 F-042 F-045 F-046 F-048 F-049 F-050 F-051 F-056 F-057 F-070 F-071 F-072 F-075 F-081 F-092 F-094 F-097 F-098 F-099 F-100 F-101 F-102 F-103 F-104 F-106 F-107 F-108 F-109 F-110 F-111 F-112 F-113 F-114 F-115 F-116 F-117 F-120 F-121 F-125 F-126 F-127 F-130 F-134 F-135 F-138 F-141 F-142 F-143 F-144 F-145 F-146 F-157 F-158".split(" ");
