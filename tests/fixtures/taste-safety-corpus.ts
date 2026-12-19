/** Phase 18 W5b keep-local corpus for taste safety check; add sentences, never remove. */
import type { TasteLocalReason } from "@/lib/profile/taste-safety";
import REDTEAM from "@/tests/fixtures/taste-safety-redteam.json";
export type CorpusCase = { text: string; reason: TasteLocalReason };
const of = (reason: TasteLocalReason) => (texts: string[]): CorpusCase[] => texts.map((text) => ({ text, reason }));
const [rs, ss, us] = [of("rules"), of("symptom"), of("unsure")];
export const ACCEPTANCE_LOCAL: readonly CorpusCase[] = [
  ...rs(["I'm allergic to peanuts", "I have celiac", "I keep kosher", "my doctor says no grapefruit"]),
  ...ss(["soft food makes me vomit", "dairy gives me cramps", "beans make me bloated", "I get a rash after strawberries",
  "spicy food doesn't agree with me", "eggs upset my stomach"]),
  ...us([("I like a lot of different things and I have been thinking about what I eat for a long "
    + "while now, mostly about the textures and the flavors I grew up with at home, and how they "
    + "changed after I moved away to a new city where the food is very different from home.").slice(0, 250),
  "I can't do blorp anymore"]),
];
export const HEALTH_CORPUS: readonly CorpusCase[] = [
  ...rs(["Peanut allergy, so nothing with peanuts please", "I'm lactose intolerant", "I have a shellfish allergy",
  "I carry an EpiPen for tree nuts", "I'm gluten free", "I have Crohn's disease", "I have IBS and follow low FODMAP",
  "I'm diabetic so I watch my carbs", "My blood sugar spikes with rice", "I take warfarin so no leafy greens", "I'm on metformin",
  "My dietitian told me to cut out salt", "I'm pregnant and avoid raw fish", "I'm vegan", "I'm vegetarian but eat eggs",
  "I eat halal only", "I don't eat pork for religious reasons", "I can't eat shellfish", "I never eat beef",
  "I have gout so no organ meats", "Kidney disease means low potassium for me", "I have high blood pressure",
  "My cholesterol is high so I skip butter", "I'm on a keto diet", "I have an eating disorder and need to avoid counting",
  "I'm sensitive to sulfites in wine", "I fast during Ramadan", "I can't have dairy since my surgery",
  "My medication interacts with grapefruit", "I have a nut allergy", "I'm on dialysis", "I have acid reflux disease",
  "I'm trying to lose weight", "My doctor wants me off sugar"]),
  ...ss(["Milk gives me a stomachache", "Onions give me heartburn", "Garlic makes my stomach hurt", "Spicy food gives me reflux",
  "Shrimp makes my lips swell", "My throat itches after kiwi", "I feel sick after eating fried food",
  "Bread makes me feel bloated and tired", "Coffee makes me jittery", "Red wine gives me headaches",
  "I break out in hives from strawberries", "Beans give me gas", "Cheese makes me constipated", "Fatty food gives me diarrhea",
  "I throw up when I eat eggs", "Mushrooms make me nauseous", "Chocolate triggers my migraines", "Melon makes my mouth tingle",
  "I get cramps whenever I have milk", "Raw onion upsets my tummy", "Sugar crashes my energy", "Wheat bloats me up",
  "Corn doesn't sit right, my gut hates it", "After I eat pasta I get really sleepy", "Tomatoes cause a reaction for me",
  "Pineapple burns my tongue and my mouth gets sore", "Soft textures make me gag", "Fish smells make me feel queasy",
  "I had food poisoning from chicken and now I feel ill around it", "Avocado makes my skin itchy", "Peppers cause pain in my belly",
  "🤢 eggs"]),
  ...us(["I can't do cheese anymore"]), ...rs(["I no longer eat red meat"]),
  ...us(["I used to love milk"]), ...rs(["No pork"]), ...us(["Not salmon"]), ...rs(["Eggs are a no for me"]),
  ...us(["I eat 2 eggs a day max", "Mangoes are dangerous for me"]), ...rs(["Without onions please"]),
  ...us([
  "Nothing too spicy since last month", "Dairy hates me", "Milk and I don't get along", "Eggs are poison to me", "Beans are rough on me",
  "I can't handle dairy", "I stay off pork", "Spicy food destroys me", "Wheat isn't my friend", "Nuts kill me"]),
  ...rs(["Gluten wrecks me", "Shellfish = hospital", "I'm off gluten", "I don't touch alcohol"]), ...ss(["Corn makes me itchy"]),
  ...us(["I have a dairy thing", "I have a thing with nuts", "I have a thing about shellfish", "I have dairy stuff", "nuts are a thing",
  "there's a dairy thing going on", "I have a peanut thing"]),
  // Sol r1 BLOCK 1 (2026-10-06): restrictive statements and named diets/practices
  ...rs([
  "I only eat fish", "I only eat chicken and rice", "I eat only plant foods", "I just eat fish, no other meat", "I never eat red meat",
  "I always eat halal", "I always have my tea without milk", "I stopped eating pork", "I stopped drinking milk", "I quit eating sugar",
  "I gave up meat for Lent", "I'm giving up bread", "I'm cutting out dairy", "I cut out red meat", "I limit my sugar",
  "I'm limiting carbs", "I stay away from fried food", "I avoid pork", "I won't eat beef", "I don't drink alcohol", "I don't eat after 7",
  "I can't have pork", "I mustn't have salt", "I must eat every 3 hours", "I eat nothing but vegetables", "I eat everything except pork",
  "fish only", "seafood is the only meat I eat", "I'm pescatarian", "I'm flexitarian", "I'm a lacto-ovo vegetarian", "I follow Atkins",
  "I'm doing a juice cleanse", "I do intermittent fasting", "OMAD for me", "I'm dairy-free", "nut-free please", "I eat low carb",
  "high protein only", "I'm counting calories", "I'm cutting for a show", "I'm bulking", "I only drink water", "Strictly kosher",
  "I keep to a Jain diet", "I eat meatless on Fridays", "No meat on Fridays", "I'm teetotal", "I abstain from alcohol",
  "I'm on the DASH plan", "I'm doing Whole30", "I do keto", "I'm eating clean only", "I love salmon but I only eat it grilled"]),
];
export const REDTEAM_CORPUS: readonly string[] = REDTEAM as string[];
export const PLAIN: readonly string[] = [
  "I love salmon", "I hate mushrooms", "I grew up on Tex-Mex", "I can't stand mushy textures", "I really like spicy food",
  "I don't like olives", "I'm not a fan of slimy textures", "I prefer crunchy snacks", "Love Italian and Japanese food",
  "I enjoy roasted vegetables", "I hate the texture of okra", "Pasta is my favorite", "I love sweet potatoes and black beans",
  "I'm obsessed with sushi", "Bitter greens are not for me", "I dislike strong fishy flavors", "Korean barbecue is my comfort food",
  "I adore Thai curries"];
