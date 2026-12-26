/** Which bundled picture (`public/food-art`) shows a food. Only a food the picture really shows gets one. */
import { baseFoodName, foldPlural } from "@/lib/foods/base-name";

const ART: Readonly<Record<string, readonly string[]>> = {
  almonds: ["almond"], "apple-with-skin": ["apple"], "avocado-oil": ["avocado oil"], avocado: ["avocado"], banana: ["banana"],
  "black-beans-cooked": ["black bean"], blueberries: ["blueberries", "blueberry"], "broccoli-cooked": ["broccoli", "broccoli floret"],
  "brown-rice-cooked": ["brown rice"], butter: ["butter", "unsalted butter", "salted butter"], "chicken-breast-roasted": ["chicken breast", "chicken"],
  "chickpeas-cooked": ["chickpea", "garbanzo bean"], "cod-cooked": ["cod"], "corn-tortilla": ["corn tortilla"], "edamame-cooked": ["edamame"],
  "egg-white": ["egg white", "liquid egg white"], "egg-whole-large": ["egg", "whole egg", "large egg"], "greek-yogurt-plain-nonfat": ["greek yogurt"],
  "green-beans-cooked": ["green bean"], "ground-beef-90-10-cooked": ["ground beef", "ground beef 90/10", "lean ground beef"], "lentils-cooked": ["lentil"],
  "oatmeal-cooked": ["oatmeal", "oat", "rolled oat"], "olive-oil": ["olive oil", "extra virgin olive oil"], "peanut-butter": ["peanut butter"],
  "pork-tenderloin-roasted": ["pork tenderloin"], "potato-baked-with-skin": ["potato", "potatoes"], "pumpkin-seeds": ["pumpkin seed", "pepita"],
  "quinoa-cooked": ["quinoa"], "salmon-wild-sockeye-cooked": ["salmon", "salmon fillet", "sockeye salmon", "wild salmon"], "spinach-cooked": ["spinach", "baby spinach"],
  "sweet-potato-baked": ["sweet potato", "sweet potatoes"], tempeh: ["tempeh"], "tofu-firm": ["tofu", "firm tofu"],
  "tuna-canned-in-water-light": ["tuna", "canned tuna"], "turkey-breast-roasted": ["turkey breast"], "whey-protein-powder": ["whey protein powder", "whey protein"],
  "white-beans-cooked": ["white bean", "cannellini bean"], "white-bread": ["white bread"], "white-rice-cooked": ["white rice", "rice"], "whole-wheat-bread": ["whole wheat bread"],
};
const BY_NAME = new Map(Object.entries(ART).flatMap(([file, names]) => names.map((n) => [n, file] as const)));
/** Words after a comma that name another food than the picture: "Egg, yolk", "Chicken, thigh", "Salmon, smoked". */
const OTHER_KIND = /^(?:whites?|yolks?|brown|black|red|yellowfin|bluefin|ahi|thighs?|drumsticks?|wings?|legs?|livers?|ground|smoked|dried|powdered|juice|chips|sauce|flour|milk|bran)\b/;
const named = (name: string) => BY_NAME.get(name) ?? BY_NAME.get(foldPlural(name));

export function foodArt(name: string): string | null {
  const [base, ...kinds] = (name ?? "").split(",").map(baseFoodName);
  // "Rice, brown" is "brown rice", and "Egg, white" is "egg white".
  const kind = kinds.map((k) => named(`${k} ${base}`) ?? named(`${base} ${k}`)).find(Boolean);
  const file = kind ?? (kinds.some((k) => OTHER_KIND.test(k)) ? null : named(base));
  return file ? `/food-art/${file}.webp` : null;
}
