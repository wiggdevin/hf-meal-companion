/**
 * The foods the US government publishes an average price for, under the names a shopping list uses.
 * `key` is the series of the Bureau of Labor Statistics (monthly), or `ers:`, the form and the name in the USDA tables (yearly, fruit and vegetables).
 * No price stands here: they are in `prices.json`, with the share of each fruit and vegetable that is eaten.
 */
export type AverageFood = {
  key: string;
  /** Names of the food, as a shop's label would say them. A label that says more than the list is not that food: "Squash" is no acorn squash. */
  labels: readonly string[];
  /** What the price is for: grams, millilitres or pieces. */
  kind: "g" | "ml" | "ct"; per: number;
  /** The smallest pack a shop commonly sells. Null when it is sold by weight. */
  pack: number | null;
  /** One whole piece as it lies in the shop, where the app's food table knows none, or another one. */
  each?: number;
  /** A common bag or bunch of what is sold by weight. */
  bag?: number;
  /** The name that the app's food table knows it by. */
  table?: string;
  /** The USDA row that says how much of it is eaten. Its own row when left out. */
  like?: string;
  /** What is on the plate for one gram bought, where no USDA row says it. */
  eaten?: number;
  /** Grams to buy for one gram on the plate, when the list names a cooked amount. */
  raw?: number;
};
const LB = 453.592, OZ = 28.3495, GALLON = 3785.41, CAN = 15 * OZ, BAG = 12 * OZ;
/** Rough shares, good enough for "about". Meat loses a quarter in the pan. With bones and skin, half of what is bought ends on the plate. Bacon loses two thirds, most of it fat. Rice and pasta take up water. */
const PAN = 4 / 3, BACON = 3, DRY = 0.4;
export const BONES = 2;
const lb = (key: string, labels: string | readonly string[], pack: number | null = null, more: Partial<AverageFood> = {}): AverageFood =>
  ({ key, labels: typeof labels === "string" ? [labels] : labels, kind: "g", per: LB, pack, ...more });
const meat = (key: string, labels: string | readonly string[], raw = PAN, pack: number | null = null) => lb(key, labels, pack, { raw });
const steak = (key: string, label: string) => lb(key, label, null, { raw: PAN, each: 10 * OZ });
const usda = (form: string) => (name: string, labels: string | readonly string[], pack: number | null = null, more: Partial<AverageFood> = {}) => lb(`ers:${form}:${name}`, labels, pack, more);
const fresh = usda("Fresh"), canned = usda("Canned"), dried = usda("Dried"), frozen = usda("Frozen");
const juice = (name: string, label: string): AverageFood => ({ key: `ers:Juice:${name}`, labels: [label], kind: "ml", per: 473.176, pack: 52 * 29.5735 });
const milk = (key: string, labels: readonly string[]): AverageFood => ({ key, labels, kind: "ml", per: GALLON, pack: GALLON / 2 });

const SHAPES = ["Macaroni", "Elbow Macaroni", "Penne", "Rigatoni", "Rotini", "Fusilli", "Linguine", "Fettuccine"];

export const AVERAGE_FOODS: readonly AverageFood[] = [
  meat("APU0000FF1101", "Boneless Skinless Chicken Breast"), lb("APU0000706111", "Whole Chicken", null, { raw: BONES, each: 4.5 * LB }), meat("APU0000706212", ["Chicken Legs", "Chicken Drumsticks", "Chicken Leg Quarters"], BONES),
  // "Lean" alone is the lean series. Between it and plain ground beef stands the average of all ground beef.
  meat("APU0000703112", ["Ground Beef", "80/20 Ground Beef"]), meat("APU0000703111", "Ground Chuck"), meat("APU0000703113", ["90% Lean Ground Beef", "Lean Ground Beef", "Extra Lean Ground Beef"]), meat("APU0000FC1101", "85% Lean Ground Beef"),
  steak("APU0000FC3101", "Beef Steak"), meat("APU0000703213", "Beef Chuck Roast"), meat("APU0000703311", "Beef Round Roast"), meat("APU0000703432", ["Beef Stew Meat", "Stew Meat"]), steak("APU0000703511", "Beef Round Steak"), steak("APU0000703613", "Beef Sirloin Steak"),
  meat("APU0000704212", "Boneless Pork Chops"), meat("APU0000704312", "Boneless Ham", 1, 8 * OZ), meat("APU0000704111", "Sliced Bacon", BACON, 12 * OZ),
  { key: "APU0000708111", labels: ["Large Eggs", "Large White Eggs", "Large Brown Eggs"], kind: "ct", per: 12, pack: 12 },
  milk("APU0000FJ1101", ["Milk", "2% Reduced Fat Milk", "1% Low Fat Milk", "Fat Free Skim Milk"]), milk("APU0000709112", ["Whole Milk"]),
  { key: "APU0000FJ4101", labels: ["Yogurt", "Plain Whole Milk Yogurt", "Plain Low Fat Yogurt", "Plain Nonfat Yogurt", "Vanilla Low Fat Yogurt"], kind: "g", per: 8 * OZ, pack: 8 * OZ },
  lb("APU0000FS1101", ["Butter Sticks", "Salted Butter", "Unsalted Butter"], LB), lb("APU0000710212", ["Cheddar Cheese", "Cheese", "Shredded Cheese", "Sliced Cheese", "Sharp Cheddar", "Mild Cheddar", "Medium Cheddar", "Shredded Cheddar", "Sliced Cheddar", "Cheddar Cheese Block"], 8 * OZ), lb("APU0000710211", "American Cheese", 12 * OZ),
  { key: "APU0000710411", labels: ["Ice Cream", "Vanilla Ice Cream", "Chocolate Ice Cream"], kind: "ml", per: GALLON / 2, pack: GALLON / 2 },
  lb("APU0000701312", ["Long Grain White Rice", "Rice"], LB, { raw: DRY }),
  lb("APU0000701322", ["Spaghetti Pasta", "Spaghetti Noodles", "Pasta", ...SHAPES, ...SHAPES.map((shape) => `${shape} Pasta`)], LB, { raw: DRY }),
  lb("APU0000702111", ["White Bread", "Bread", "Sliced Bread", "Sliced White Bread"], 20 * OZ), lb("APU0000701111", ["All Purpose Flour", "Flour"], 2 * LB),
  lb("APU0000714233", ["Dry Black Beans", "Dry Pinto Beans", "Dry Kidney Beans", "Dry Navy Beans", "Dry White Beans", "Dry Great Northern Beans", "Dry Beans"], LB, { like: "ers:Dried:Black beans" }), lb("APU0000715211", ["Granulated White Sugar", "Sugar"], 4 * LB),
  // The list counts coffee in the cup: a litre takes 55 grams of ground coffee.
  lb("APU0000717311", ["Coffee", "Black Coffee"], 12 * OZ, { eaten: 18 }), lb("APU0000717311", "Ground Coffee", 12 * OZ), { key: "APU0000718311", labels: ["Potato Chips"], kind: "g", per: 16 * OZ, pack: 8 * OZ }, lb("APU0000702421", "Chocolate Chip Cookies", 12 * OZ),
  lb("APU0000711211", "Bananas", null, { like: "ers:Fresh:Bananas", bag: 2.5 * LB }), lb("APU0000711412", "Lemons", null, { eaten: 0.53 }), { key: "APU0000711415", labels: ["Strawberries"], kind: "g", per: 12 * OZ, pack: LB, like: "ers:Fresh:Strawberries" },
  lb("APU0000712112", ["Potatoes", "White Potatoes", "Russet Potatoes"], null, { like: "ers:Fresh:Potatoes", bag: 5 * LB }), lb("APU0000FL2101", "Romaine Lettuce", null, { like: "ers:Fresh:Lettuce, romaine, heads" }), lb("APU0000FL2101", "Romaine Hearts", null, { like: "ers:Fresh:Lettuce, romaine, heads", each: 6 * OZ }), lb("APU0000712311", "Tomatoes", null, { like: "ers:Fresh:Tomatoes, large round" }),

  fresh("Apples", ["Apples", "Gala Apples", "Fuji Apples", "Honeycrisp Apples", "Granny Smith Apples", "Red Delicious Apples", "Green Apples", "Red Apples"], null, { bag: 3 * LB }), fresh("Apricots", "Apricots"), fresh("Blackberries", "Blackberries", 6 * OZ), fresh("Blueberries", "Blueberries", 6 * OZ), fresh("Cantaloupe", "Cantaloupe"),
  fresh("Cherries", "Cherries"), fresh("Clementines", "Clementines", null, { bag: 3 * LB }), fresh("Grapefruit", "Grapefruit"), fresh("Grapes", ["Grapes", "Red Grapes", "Green Grapes", "Black Grapes", "Seedless Grapes", "Red Seedless Grapes", "Green Seedless Grapes"], null, { bag: 2 * LB }), fresh("Honeydew", "Honeydew"), fresh("Kiwi", "Kiwi"), fresh("Mangoes", "Mangoes"), fresh("Nectarines", "Nectarines"),
  fresh("Oranges", ["Oranges", "Navel Oranges", "Valencia Oranges"], null, { bag: 4 * LB }), fresh("Papaya", "Papaya"), fresh("Peaches", "Peaches"), fresh("Pears", ["Pears", "Bartlett Pears", "Bosc Pears", "Anjou Pears"]), fresh("Pineapple", "Pineapple"), fresh("Plum", "Plums"), fresh("Pomegranate", "Pomegranate"),
  fresh("Raspberries", "Raspberries", 6 * OZ), fresh("Watermelon", "Watermelon"),
  fresh("Acorn squash", "Acorn Squash"), fresh("Artichoke", "Artichokes"), fresh("Asparagus", "Asparagus"), fresh("Avocados", ["Avocados", "Hass Avocados"]), fresh("Broccoli heads", "Broccoli"), fresh("Brussels sprouts", "Brussels Sprouts"), fresh("Butternut squash", "Butternut Squash"),
  fresh("Cabbage, green", ["Cabbage", "Green Cabbage"]), fresh("Cabbage, red", "Red Cabbage"), fresh("Carrots, raw whole", "Carrots", null, { bag: LB }), fresh("Carrots, baby", "Baby Carrots", LB), fresh("Cauliflower heads", "Cauliflower"), fresh("Celery, trimmed bunches", "Celery", LB), fresh("Collard greens", "Collard Greens"),
  fresh("Corn", ["Corn on the Cob", "Sweet Corn"], null, { each: 190 }), fresh("Cucumbers with peel", "Cucumbers"), fresh("Green beans", "Green Beans"), fresh("Green peppers", ["Bell Peppers", "Green Bell Peppers", "Green Peppers"]), fresh("Red peppers", ["Red Bell Peppers", "Red Peppers"], null, { each: 145, table: "Bell Peppers" }), fresh("Kale", "Kale", null, { bag: 8 * OZ }),
  fresh("Lettuce, iceberg", ["Iceberg Lettuce", "Lettuce"]), fresh("Mushrooms, whole", "Mushrooms", 8 * OZ), fresh("Okra", "Okra"), fresh("Onions", ["Onions", "Yellow Onions", "White Onions", "Red Onions", "Sweet Onions"], null, { bag: 3 * LB }), fresh("Radish", "Radishes", 8 * OZ), fresh("Spinach, eaten raw", ["Spinach", "Baby Spinach"], 8 * OZ),
  fresh("Sweet potatoes", "Sweet Potatoes"), fresh("Tomatoes, grape and cherry", ["Cherry Tomatoes", "Grape Tomatoes"], 10 * OZ), fresh("Tomatoes, Roma and plum", "Roma Tomatoes", null, { each: 70, table: "Tomatoes" }), fresh("Turnip greens", "Turnip Greens"), fresh("Zucchini", "Zucchini"),

  canned("Tomatoes", ["Canned Tomatoes", "Canned Crushed Tomatoes", "Canned Diced Tomatoes"], CAN), canned("Corn", "Canned Corn", CAN), canned("Green beans", "Canned Green Beans", CAN), canned("Pumpkin", "Canned Pumpkin", CAN), canned("Black beans", "Canned Black Beans", CAN),
  canned("Kidney beans", "Canned Kidney Beans", CAN), canned("Pinto beans", "Canned Pinto Beans", CAN), canned("Navy beans", "Canned Navy Beans", CAN), canned("Great northern beans", "Canned White Beans", CAN), canned("Peaches, in juice", "Canned Peaches in Juice", CAN),
  canned("Peaches, in syrup or water", "Canned Peaches in Syrup", CAN), canned("Pineapple, in juice", "Canned Pineapple in Juice", CAN), canned("Pineapple, in syrup or water", "Canned Pineapple in Syrup", CAN), canned("Fruit cocktail, in juice", "Canned Fruit Cocktail in Juice", CAN), canned("Apples, applesauce", "Unsweetened Applesauce", 24 * OZ),
  canned("Olives", ["Black Olives", "Green Olives", "Olives"], 6 * OZ, { table: "Olives" }),
  dried("Lentils", ["Dry Lentils", "Dry Green Lentils", "Dry Brown Lentils"], LB), dried("Blackeye peas", "Dry Black Eyed Peas", LB), dried("Grapes (raisins)", "Raisins", 12 * OZ), dried("Dates", "Dates", 8 * OZ), dried("Plum (prunes)", "Prunes", 8 * OZ), dried("Apricots", "Dried Apricots", 6 * OZ), dried("Cranberries", "Dried Cranberries", 6 * OZ),
  frozen("Berries, mixed", "Frozen Mixed Berries", LB), frozen("Blueberries", "Frozen Blueberries", LB), frozen("Raspberries", "Frozen Raspberries", 12 * OZ), frozen("Strawberries", "Frozen Strawberries", LB), frozen("Broccoli", "Frozen Broccoli", BAG), frozen("Cauliflower", "Frozen Cauliflower", BAG), frozen("Corn", "Frozen Corn", BAG),
  frozen("Green beans", "Frozen Green Beans", BAG), frozen("Green peas", ["Frozen Peas", "Frozen Green Peas", "Peas", "Green Peas"], BAG), frozen("Spinach", "Frozen Spinach", BAG), frozen("Potatoes, french fries", "Frozen French Fries", 28 * OZ),
  juice("Oranges, ready to drink", "Orange Juice"), juice("Apples, ready to drink", "Apple Juice"), juice("Grapes, ready to drink", "Grape Juice"),
];
/** The USDA row with the share that is eaten. */
export const shareKey = (food: AverageFood): string => food.like ?? food.key;
