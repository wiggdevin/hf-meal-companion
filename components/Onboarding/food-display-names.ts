const SHORT_NAMES: Readonly<Record<string, string>> = {
  "chicken-breast-roasted": "Chicken", "turkey-breast-roasted": "Turkey", "ground-beef-90-10-cooked": "Beef",
  "pork-tenderloin-roasted": "Pork", "salmon-wild-sockeye-cooked": "Salmon", "tuna-canned-in-water-light": "Tuna",
  "cod-cooked": "Cod", "egg-white": "Egg whites", "whey-protein-powder": "Whey", "egg-whole-large": "Eggs",
  "greek-yogurt-plain-nonfat": "Yogurt", "tofu-firm": "Tofu", tempeh: "Tempeh", "edamame-cooked": "Edamame",
  "lentils-cooked": "Lentils", "black-beans-cooked": "Black beans", "chickpeas-cooked": "Chickpeas",
  "white-beans-cooked": "White beans", "white-rice-cooked": "White rice", "brown-rice-cooked": "Brown rice",
  "quinoa-cooked": "Quinoa", "oatmeal-cooked": "Oatmeal", "potato-baked-with-skin": "Potato",
  "sweet-potato-baked": "Sweet potato", banana: "Banana", "apple-with-skin": "Apple", "white-bread": "White bread",
  "corn-tortilla": "Tortilla", "whole-wheat-bread": "Wheat bread", blueberries: "Blueberries",
  "broccoli-cooked": "Broccoli", "green-beans-cooked": "Green beans", "spinach-cooked": "Spinach",
  "olive-oil": "Olive oil", "avocado-oil": "Avocado oil", avocado: "Avocado", "peanut-butter": "Peanut butter",
  almonds: "Almonds", "pumpkin-seeds": "Pumpkin seeds", butter: "Butter",
};

export const foodShortName = (starterId: string, fullName: string): string => SHORT_NAMES[starterId] ?? fullName;
