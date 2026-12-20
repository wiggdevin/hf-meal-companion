#!/usr/bin/env python3
"""Build lib/food-db.json from USDA SR Legacy (2018-04 CSV in ~/Backups/usda/sr_legacy/).

Usage: python3 scripts/build-food-db.py > lib/food-db.json
"""
import csv, json, os, re, sys
from collections import defaultdict, namedtuple

SR = os.path.expanduser("~/Backups/usda/sr_legacy")
NUTRIENTS = {"1008": "kcal", "1003": "protein", "1005": "carbs", "1004": "fat", "1079": "fiber"}
MACROS = ["kcal", "protein", "carbs", "fat", "fiber"]
Recipe = namedtuple("Recipe", ["parts", "portions"])
RAMEN_BOWL = Recipe(
    [(85, ["soup", "ramen noodle", "chicken flavor", "dry"]), (480, ["water", "bottled", "generic"])],
    [{"label": "1 bowl (1 package, 2 cups water)", "grams": 565}, {"label": "1 cup", "grams": 240}])
OVERNIGHT_OATS = Recipe(
    [(40, ["cereals", "oats", "regular and quick", "not fortified", "dry"]),
     (122, ["milk", "reduced fat", "2% milkfat", "with added vitamin a and vitamin d"])],
    [{"label": "1 jar (1/2 cup oats, 1/2 cup milk)", "grams": 162}])
_RECIPES = {"@RAMEN_BOWL": RAMEN_BOWL, "@OVERNIGHT_OATS": OVERNIGHT_OATS}
SERVING_KCAL = {"meal": 900, "fat": 250, "sweet": 450, "dairy": 350, "fruit": 250, "vegetable": 200, "drink": 400}
SERVING_KCAL_OTHER, SERVING_KCAL_FLOOR, DEFAULT_OVERRIDES = 450, {"meal": 150}, {"miso-paste": "1 tbsp"}

def _parse_table(text):
    rows, cat = [], None
    for line in text.strip().splitlines():
        if not line.startswith("  "): cat, line = line.split(": ", 1)
        for entry in line.strip().split(" ; "):
            name, rhs = entry.split("|", 1)
            rows.append((name, cat, _RECIPES[rhs] if rhs in _RECIPES else rhs.split("~")))
    return rows

# (friendly name, category, keywords | @recipe), grouped by category.
CURATED = _parse_table("""
protein: Sirloin steak, broiled|beef~top sirloin~separable lean only~trimmed to 0~broiled ; Pork sausage, cooked|sausage~pork~fresh~cooked
  Chicken thigh with skin, roasted|chicken~broilers~thigh~meat and skin~roasted ; Duck breast, roasted|duck~domesticated~meat only~roasted
  Granola bar, soft, peanut butter|snacks~granola bar~soft~coated~peanut butter ; Lamb chop, broiled|lamb~loin~separable lean only~broiled
  Pork chop, broiled|pork~loin~center loin~chops~separable lean only~broiled ; Flank steak, broiled|beef~flank~separable lean only~broiled
  Albacore tuna, canned in water|tuna~white~canned in water~drained solids ; Salmon, Atlantic farmed, cooked|salmon~atlantic~farmed~cooked
  Chicken drumstick, roasted|chicken~broilers~drumstick~meat only~roasted ; Ribeye steak, grilled|beef~rib eye~separable lean only~grilled
  Filet mignon, broiled|beef~tenderloin~steak~separable lean only~broiled ; Halibut, cooked|halibut~atlantic and pacific~cooked~dry heat
  New York strip, broiled|beef~top loin~steak~separable lean only~broiled ; Skirt steak, broiled|beef~skirt~separable lean only~broiled
  Rotisserie chicken, breast|chicken~broiler~rotisserie~breast~meat only ; Chicken thigh, roasted|chicken~broilers~thigh~meat only~roasted
  Pork shoulder, roasted|pork~shoulder~blade~separable lean only~roasted ; Leg of lamb, roasted|lamb~leg~whole~separable lean only~roasted
  Pulled pork|pork~fresh~shoulder~arm picnic~separable lean only~roasted ; Sea bass, cooked|sea bass~mixed species~cooked~dry heat
  Tuna, canned in water, light|tuna~light~canned in water~drained solids ; Whey protein powder|beverages~protein powder~whey based
  Chuck roast, braised|beef~chuck~pot roast~separable lean only~braised ; Pork ribs, roasted|pork~spareribs~separable lean and fat~roasted
  Sardines, canned in oil|sardine~atlantic~canned in oil~drained solids ; Turkey breast, roasted|turkey~breast~meat only~roasted
  Beef short ribs, braised|beef~short ribs~separable lean only~braised ; Chicken breast, roasted|chicken~broilers~breast~meat only~roasted
  Pork tenderloin, roasted|pork~tenderloin~separable lean only~roasted ; Chicken wing, roasted|chicken~broilers~wing~meat and skin~roasted
  Ground beef 90/10, cooked|beef~ground~90% lean~patty~cooked~broiled ; Tuna, canned in oil, light|tuna~light~canned in oil~drained solids
  Ground beef 85/15, cooked|beef~ground~85% lean~patty~cooked~broiled ; Catfish, cooked|catfish~channel~farmed~cooked~dry heat
  Ground beef 80/20, cooked|beef~ground~80% lean~patty~cooked~broiled ; Anchovies, canned|anchovy~canned in oil~drained solids
  Brisket, braised|beef~brisket~flat half~separable lean only~braised ; Ground chicken, cooked|chicken~ground~crumbles~cooked
  Canned salmon, pink|salmon~pink~canned~drained solids ; Shrimp, cooked|shrimp~mixed species~cooked~moist heat ; Beef jerky|beef~jerky
  Turkey deli slices|turkey~breast~sliced~prepackaged ; Italian sausage, cooked|sausage~italian~pork~cooked ; Chorizo|sausage~pork~chorizo
  Salmon, wild sockeye, cooked|salmon~sockeye~cooked ; Trout, cooked|trout~rainbow~farmed~cooked~dry heat ; Ham, sliced|ham~sliced~regular
  Mackerel, cooked|mackerel~atlantic~cooked~dry heat ; Lobster, cooked|lobster~northern~cooked~moist heat ; Salami|salami~dry or hard~pork
  Clams, cooked|clam~mixed species~cooked~moist heat ; Tofu, firm|tofu~firm~prepared with calcium sulfate ; Egg white|egg~white~raw~fresh
  Bacon, cooked|pork~cured~bacon~cooked~pan-fried ; Crab, cooked|crab~alaska king~cooked~moist heat ; Oysters, raw|oyster~eastern~wild~raw
  Ground lamb, cooked|lamb~ground~cooked~broiled ; Tuna, yellowfin, cooked|tuna~yellowfin~cooked ; Hot dog, beef|frankfurter~beef~unheated
  Mussels, cooked|mussel~blue~cooked~moist heat ; Squid, fried|squid~mixed species~cooked~fried ; Canadian bacon|canadian bacon~unprepared
  Egg, hard-boiled|egg~whole~cooked~hard-boiled ; Swordfish, cooked|swordfish~cooked~dry heat ; Ground turkey, cooked|turkey~ground~cooked
  Beef liver, pan-fried|beef~liver~pan-fried ; Mahi mahi, cooked|mahimahi~cooked~dry heat ; Crab cake|crab~blue~crab cakes~home recipe
  Egg, scrambled|egg~whole~cooked~scrambled ; Pepperoni|pepperoni~beef and pork~sliced ; Cod, cooked|cod~atlantic~cooked~dry heat
  Tilapia, cooked|tilapia~cooked~dry heat ; Haddock, cooked|haddock~cooked~dry heat ; Scallops, raw|scallop~mixed species~raw
  Fish sticks|fish sticks~frozen~prepared ; Edamame, cooked|edamame~frozen~prepared ; Veal cutlet, cooked|veal~cutlet~cooked
  Egg, whole, large|egg~whole~raw~fresh ; Beef stick|snacks~beef sticks~smoked ; Smoked salmon|salmon~chinook~smoked ; Tempeh|tempeh
  Pork rinds|snacks~pork skins~plain ; Bison, cooked|bison~ground~cooked ; Egg, fried|egg~whole~cooked~fried ; Egg yolk|egg~yolk~raw~fresh
  Bratwurst|bratwurst~pork~cooked
dairy: 2% milk|milk~reduced fat~2% milkfat~with added vitamin a and vitamin d ; Whole milk|milk~whole~3.25% milkfat~with added vitamin d
  Skim milk|milk~nonfat~fluid~with added vitamin a and vitamin d ; American cheese|cheese~pasteurized process~american~fortified
  Greek yogurt, plain whole milk|yogurt~greek~plain~whole milk ; Yogurt, vanilla low-fat|yogurt~vanilla~low fat~fortified
  String cheese|cheese~mozzarella~low moisture~part-skim ; Whipped cream|cream~whipped~cream topping~pressurized ; Feta cheese|cheese~feta
  Chocolate milk|milk~chocolate~fluid~commercial~whole ; Greek yogurt, plain nonfat|yogurt~greek~plain~nonfat ; Provolone|cheese~provolone
  Cottage cheese, 2%|cheese~cottage~lowfat~2% milkfat ; Yogurt, plain whole milk|yogurt~plain~whole milk ; Sour cream|cream~sour~cultured
  Mozzarella cheese|cheese~mozzarella~whole milk ; Ricotta, whole milk|cheese~ricotta~whole milk ; Half and half|cream~fluid~half and half
  Parmesan cheese|cheese~parmesan~grated ; Heavy cream|cream~fluid~heavy whipping ; Cheddar cheese|cheese~cheddar ; Brie|cheese~brie
  Goat cheese|cheese~goat~soft ; Swiss cheese|cheese~swiss ; Cream cheese|cheese~cream ; Blue cheese|cheese~blue
fat: Blue cheese dressing|salad dressing~blue or roquefort cheese dressing~commercial~regular ; Vegetable oil|oil~soybean~salad or cooking
  Coconut, shredded|nuts~coconut meat~dried~(desiccated)~sweetened~flaked ; Mixed nuts|nuts~mixed nuts~dry roasted~with peanuts~with salt
  Italian dressing|salad dressing~italian dressing~commercial~regular ; Sunflower seeds|seeds~sunflower seed kernels~dry roasted~with salt
  Margarine|margarine~regular~80% fat~composite~stick~with salt ; Sunflower seed butter|seeds~sunflower seed butter~with salt ; Lard|lard
  Pumpkin seeds|seeds~pumpkin and squash seed kernels~dried ; Caesar dressing|salad dressing~caesar dressing~regular ; Pecans|nuts~pecans
  Olives, black|olives~ripe~canned~(small-extra large) ; Olives, green|olives~pickled~canned or bottled~green ; Ghee|butter oil~anhydrous
  Ranch dressing|salad dressing~ranch dressing~regular ; Peanut butter|peanut butter~smooth style~with salt ; Walnuts|nuts~walnuts~english
  Almond butter|nuts~almond butter~plain~with salt ; Cashew butter|nuts~cashew butter~plain~with salt ; Pistachios|nuts~pistachio nuts~raw
  Light mayonnaise|salad dressing~mayonnaise~light ; Peanuts|peanuts~all types~dry-roasted~with salt ; Trail mix|snacks~trail mix~regular
  Tahini|seeds~sesame butter~tahini~from roasted ; Avocado|avocados~raw~all commercial varieties ; Macadamia nuts|nuts~macadamia nuts~raw
  Brazil nuts|nuts~brazilnuts~dried~unblanched ; Mayonnaise|salad dressing~mayonnaise~regular ; Sesame oil|oil~sesame~salad or cooking
  Sesame seeds|seeds~sesame seeds~whole~dried ; Hazelnuts|nuts~hazelnuts or filberts ; Olive oil|oil~olive~salad or cooking
  Chia seeds|seeds~chia seeds~dried ; Hemp seeds|seeds~hemp seed~hulled ; Pesto|sauce~pesto~ready-to-serve ; Cashews|nuts~cashew nuts~raw
  Pine nuts|nuts~pine nuts~dried ; Flax seeds|seeds~flaxseed ; Hummus|hummus~commercial ; Avocado oil|oil~avocado ; Canola oil|oil~canola
  Coconut oil|oil~coconut ; Butter|butter~salted ; Almonds|nuts~almonds
sweet: Chocolate chip cookie|cookies~chocolate chip~commercially prepared~regular~higher fat ; Chocolate chips|candies~semisweet chocolate
  Chocolate cake|cake~chocolate~commercially prepared with chocolate frosting ; Muffin, blueberry|muffins~blueberry~commercially prepared
  Cinnamon roll|sweet rolls~cinnamon~commercially prepared with raisins ; Oatmeal cookie|cookies~oatmeal~commercially prepared~regular
  Banana bread|bread~banana~prepared from recipe~made with margarine ; Oreo cookie|cookies~chocolate sandwich~with creme filling~regular
  M&M's|candies~mars snackfood us~m&m's milk chocolate candies ; Apple pie|pie~apple~commercially prepared~enriched flour
  Pop-Tart|toaster pastries~fruit~frosted~(include apples ; Donut, glazed|doughnuts~yeast-leavened~glazed~enriched
  Snickers bar|candies~mars snackfood us~snickers bar ; Pudding, chocolate|puddings~chocolate~ready-to-eat ; Hard candy|candies~hard
  Jello|gelatin desserts~dry mix~prepared with water ; Cheesecake|cake~cheesecake~commercially prepared ; Kit Kat|candies~kit kat
  Gummy bears|candies~gumdrops~starch jelly pieces ; Frozen yogurt|frozen yogurts~vanilla~soft-serve ; Marshmallows|candies~marshmallows
  Dark chocolate 70%|chocolate~dark~70-85% cacao ; Brownie|cookies~brownies~commercially prepared ; Ice cream, vanilla|ice creams~vanilla
  Reese's cup|candies~reese's peanut butter cups ; Pumpkin pie|pie~pumpkin~commercially prepared ; Fruit snacks|snacks~fruit leather~rolls
  Granola bar|snacks~granola bars~hard~plain ; Ice cream, chocolate|ice creams~chocolate ; Milk chocolate|candies~milk chocolate
dairy-free: Almond milk, unsweetened|beverages~almond milk~unsweetened ; Coconut milk beverage|beverages~coconut milk~sweetened
  Soy milk, unsweetened|silk~unsweetened~soymilk ; Coconut milk, canned|nuts~coconut milk~canned
carb: Kidney beans, cooked|beans~kidney~all types~mature seeds~cooked~boiled~without salt ; Ramen noodles|soup~ramen noodle~any flavor~dry
  Chickpeas, cooked|chickpeas~(garbanzo beans~mature seeds~cooked~boiled~without salt ; Corn tortilla|tortillas~ready-to-bake or -fry~corn
  Oatmeal, cooked|cereals~oats~regular and quick~cooked with water~without salt ; Macaroni and cheese|macaroni and cheese~box mix~prepared
  Potato, boiled, peeled|potatoes~boiled~cooked without skin~flesh~without salt ; Cheerios|cereals ready-to-eat~general mills~cheerios
  White bread|bread~white~commercially prepared~(includes soft bread crumbs) ; Basmati rice, cooked|rice~white~long-grain~parboiled~cooked
  Biscuit|biscuits~plain or buttermilk~refrigerated dough~higher fat~baked ; Sweet potato, boiled|sweet potato~cooked~boiled~without skin
  Sweet potato, baked|sweet potato~cooked~baked in skin~flesh~without salt ; Bagel, plain|bagels~plain~enriched~with calcium propionate
  Cream of wheat, cooked|cereals~cream of wheat~regular~cooked with water ; Spaghetti, cooked|pasta~cooked~enriched~without added salt
  Black beans, cooked|beans~black~mature seeds~cooked~boiled~without salt ; Tater tots|potatoes~frozen~french fried~cottage-cut~heated
  Pinto beans, cooked|beans~pinto~mature seeds~cooked~boiled~without salt ; Whole wheat bread|bread~whole-wheat~commercially prepared
  White beans, cooked|beans~white~mature seeds~cooked~boiled~without salt ; Dinner roll|rolls~dinner~plain~commercially prepared
  English muffin|english muffins~plain~enriched~with calcium propionate ; Grits, cooked|cereals~corn grits~white~regular~cooked with water
  Navy beans, cooked|beans~navy~mature seeds~cooked~boiled~without salt ; French toast|french toast~prepared from recipe~made with low fat
  Potato, baked, with skin|potatoes~baked~flesh and skin~without salt ; White rice, cooked|rice~white~long-grain~regular~cooked~unenriched
  Mashed potatoes|potatoes~mashed~home-prepared~whole milk and butter ; Jasmine rice, cooked|rice~white~long-grain~regular~cooked~enriched
  Graham crackers|graham crackers~plain or honey~(includes cinnamon) ; Rolled oats, dry|cereals~oats~regular and quick~not fortified~dry
  Sweet potato fries|sweet potato~frozen~cooked~baked~without salt ; Lentils, cooked|lentils~mature seeds~cooked~boiled~without salt
  Flour tortilla|tortillas~ready-to-bake or -fry~flour ; Saltine crackers|crackers~saltines~(includes oyster ; Croissant|croissants~butter
  Whole wheat pasta, cooked|pasta~whole-wheat~cooked ; Baked beans|beans~baked~canned~plain or vegetarian ; Overnight oats|@OVERNIGHT_OATS
  Cheese crackers (Goldfish)|crackers~cheese~regular ; Sushi rice, cooked|rice~white~short-grain~cooked ; Couscous, cooked|couscous~cooked
  Sourdough bread|bread~french or vienna~sourdough ; Brown rice, cooked|rice~brown~long-grain~cooked ; Pretzels|pretzels~hard~plain~salted
  Egg noodles, cooked|noodles~egg~cooked~enriched ; Tortilla chips|tortilla chips~plain~white corn ; Rice cake|rice cakes~brown rice~plain
  Refried beans|refried beans~canned~traditional ; Granola|cereals ready-to-eat~granola~homemade ; Plantain, cooked|plantains~yellow~baked
  Hamburger bun|rolls~hamburger or hotdog~plain ; Hash browns|potatoes~hash brown~home-prepared ; Cornbread|cornbread~prepared from recipe
  Corn flakes|cereals ready-to-eat~corn flakes ; Naan|bread~naan~plain~commercially prepared ; Pancake|pancakes~plain~prepared from recipe
  French fries|fast foods~potato~french fried ; Waffle|waffles~plain~prepared from recipe ; Rice noodles, cooked|rice noodles~cooked
  Popcorn, air-popped|popcorn~air-popped ; Potato chips|potato chips~plain~salted ; Wheat crackers|crackers~wheat~regular
  Taro, cooked|taro~cooked~without salt ; Pita bread|bread~pita~white~enriched ; Barley, cooked|barley~pearled~cooked
  Wild rice, cooked|wild rice~cooked ; Multigrain bread|bread~multi-grain ; Farro / spelt, cooked|spelt~cooked ; Cassava, raw|cassava~raw
  Quinoa, cooked|quinoa~cooked ; Bulgur, cooked|bulgur~cooked ; Rye bread|bread~rye
meal: Cheeseburger, fast food|fast foods~cheeseburger~single~regular patty~with condiments ; Lentil soup|soup~lentil~canned~ready-to-serve
  Clam chowder|soup~clam chowder~new england~canned~prepared with equal volume low fat ; Burrito, beef|taco bell~burrito supreme with beef
  Vegetable soup|soup~vegetarian vegetable~canned~prepared with equal volume water ; Fried rice|restaurant~chinese~fried rice~without meat
  Hamburger, fast food|fast foods~hamburger~single~regular patty~with condiments ; Taco, beef|fast foods~taco~with beef~cheese and lettuce
  Dumplings, potato & cheese (pierogi)|dumpling~potato- or cheese-filled~frozen ; Beef and broccoli|restaurant~chinese~beef and vegetables
  Sub sandwich, cold cut|fast foods~submarine sandwich~cold cut~on white bread ; Chili con carne|chili con carne~with beans~canned entree
  Egg McMuffin|fast foods~english muffin~with egg~cheese~and canadian bacon ; Sweet and sour pork|restaurant~chinese~sweet and sour pork
  Turkey sandwich|fast foods~submarine sandwich~turkey~roast beef and ham ; Pizza, cheese|pizza~cheese topping~regular crust~frozen~cooked
  Pizza, pepperoni|pizza~pepperoni topping~regular crust~frozen~cooked ; Burrito, bean and cheese|fast foods~burrito~with beans and cheese
  Fish sandwich, fast food|fast foods~fish sandwich~with tartar sauce ; Fried chicken breast|fast foods~fried chicken~breast~meat and skin
  Spaghetti with meat sauce|spaghetti~with meat sauce~frozen entree ; Chicken sandwich, fried|fast foods~chicken~fillet sandwich~plain
  Chicken soup, homemade|soup~chicken~canned~chunky~ready-to-serve ; General Tso's chicken|restaurant~chinese~general tso's chicken
  Shrimp, breaded and fried|fast foods~shrimp~breaded and fried ; Chicken and rice|restaurant~latino~chicken and rice~entree
  Breakfast burrito|fast foods~breakfast burrito~with egg ; Quesadilla, chicken|fast foods~quesadilla~with chicken ; Tuna salad|tuna salad
  Enchilada, cheese|restaurant~mexican~cheese enchilada ; Onion rings|fast foods~onion rings~breaded and fried ; Ramen bowl|@RAMEN_BOWL
  Kung pao chicken|restaurant~chinese~kung pao chicken ; Mozzarella sticks|denny's~mozzarella cheese sticks ; Miso paste|miso
  Orange chicken|restaurant~chinese~orange chicken ; Sesame chicken|restaurant~chinese~sesame chicken ; Corn dog|corn dogs~frozen~prepared
  Nachos with cheese|fast foods~nachos~with cheese ; Lo mein|restaurant~chinese~lo mein~without meat ; Beef stew|beef stew~canned entree
  Spring roll|egg rolls~vegetable~frozen~prepared ; Egg roll|restaurant~chinese~egg rolls~assorted ; Chicken parmesan|chicken parmesan
  Chicken pot pie|chicken pot pie~frozen entree ; Chicken nuggets|mcdonald's~chicken mcnuggets ; Lasagna|lasagna~with meat~frozen~prepared
  BLT sandwich|fast foods~bacon~lettuce~tomato ; Chicken tenders|fast foods~chicken tenders ; Potato salad|potato salad~home-prepared
  Omelet, cheese|egg~whole~cooked~omelet ; Falafel|falafel~home-prepared
vegetable: Yellow squash, cooked|squash~summer~crookneck and straightneck~cooked~boiled~drained~without salt ; Broccoli, raw|broccoli~raw
  Zucchini, cooked|squash~summer~zucchini~includes skin~cooked~boiled~drained~without salt ; Pumpkin, canned|pumpkin~canned~without salt
  Artichoke, cooked|artichokes~(globe or french)~cooked~boiled~drained~without salt ; Kale, cooked|kale~cooked~boiled~drained~without salt
  Brussels sprouts, cooked|brussels sprouts~cooked~boiled~drained~without salt ; Carrot, cooked|carrots~cooked~boiled~drained~without salt
  Bok choy, cooked|cabbage~chinese~pak-choi~cooked~boiled~drained~without salt ; Portobello mushroom, grilled|mushrooms~portabella~grilled
  Butternut squash, baked|squash~winter~butternut~cooked~baked~without salt ; Parsnips, cooked|parsnips~cooked~boiled~drained~without salt
  Crushed tomatoes, canned|tomatoes~red~ripe~canned~packed in tomato juice ; Broccoli, cooked|broccoli~cooked~boiled~drained~without salt
  Green beans, cooked|beans~snap~green~cooked~boiled~drained~without salt ; Marinara sauce|sauce~pasta~spaghetti/marinara~ready-to-serve
  Baby food pouch, vegetable|babyfood~vegetable~butternut squash and corn ; Eggplant, cooked|eggplant~cooked~boiled~drained~without salt
  Spaghetti squash, cooked|squash~winter~spaghetti~cooked~without salt ; Acorn squash, baked|squash~winter~acorn~cooked~baked~without salt
  Corn on the cob|corn~sweet~yellow~cooked~boiled~drained~without salt ; Corn, canned|corn~sweet~yellow~canned~whole kernel~drained solids
  Mushrooms, cooked|mushrooms~white~cooked~boiled~drained~without salt ; Peas, cooked|peas~green~frozen~cooked~boiled~drained~without salt
  Cauliflower, cooked|cauliflower~cooked~boiled~drained~without salt ; Swiss chard, cooked|chard~swiss~cooked~boiled~drained~without salt
  Collard greens, cooked|collards~cooked~boiled~drained~without salt ; Cabbage, cooked|cabbage~cooked~boiled~drained~without salt
  Spinach, cooked|spinach~cooked~boiled~drained~without salt ; Cherry tomatoes|tomatoes~red~ripe~raw~year round average ; Kimchi|kimchi
  Onion, sautéed|onions~cooked~boiled~drained~without salt ; Tomato paste|tomato products~canned~paste~without salt ; Arugula|arugula~raw
  Zucchini, raw|squash~summer~zucchini~includes skin~raw ; Tomato, raw|tomatoes~red~ripe~raw~year round average ; Cabbage, raw|cabbage~raw
  Pickles, dill|pickles~cucumber~dill or kosher dill ; Asparagus, cooked|asparagus~cooked~boiled~drained ; Cucumber|cucumber~with peel~raw
  Sauerkraut|sauerkraut~canned~solids and liquids ; Tomato sauce|tomato sauce~canned~no salt added ; Iceberg lettuce|lettuce~iceberg~raw
  Romaine lettuce|lettuce~cos or romaine~raw ; Bell pepper, green|peppers~sweet~green~raw ; Green onion|onions~spring or scallions~raw
  Beets, cooked|beets~cooked~boiled~drained ; Bell pepper, red|peppers~sweet~red~raw ; Mixed greens|lettuce~green leaf~raw
  Mushrooms, raw|mushrooms~white~raw ; Cauliflower, raw|cauliflower~raw ; Salsa|sauce~salsa~ready-to-serve ; Jalapeño|peppers~jalapeno~raw
  Seaweed, nori|seaweed~laver~raw ; Spinach, raw|spinach~raw ; Carrot, raw|carrots~raw ; Celery, raw|celery~raw ; Onion, raw|onions~raw
  Coleslaw|kfc~coleslaw ; Radish|radishes~raw ; Kale, raw|kale~raw ; Garlic|garlic~raw
fruit: Fruit salad|fruit salad~(peach and pear and apricot and pineapple and cherry)~canned~juice pack ; Cantaloupe|melons~cantaloupe~raw
  Applesauce, unsweetened|applesauce~canned~unsweetened~without added ascorbic acid ; Peaches, canned in juice|peaches~canned~juice pack
  Fruit cocktail, canned|fruit cocktail~canned~juice pack ; Pineapple, canned in juice|pineapple~canned~juice pack ; Apricot|apricots~raw
  Grapefruit|grapefruit~raw~pink and red~all areas ; Dried apricots|apricots~dried~sulfured~uncooked ; Cranberries, raw|cranberries~raw
  Grapes|grapes~red or green~(european type~raw ; Dried cranberries|cranberries~dried~sweetened ; Apple, with skin|apples~raw~with skin
  Orange|oranges~raw~all commercial varieties ; Pineapple|pineapple~raw~all varieties ; Prunes|plums~dried~(prunes)~uncooked
  Strawberries|strawberries~raw ; Blackberries|blackberries~raw ; Lemon|lemons~raw~without peel ; Honeydew|melons~honeydew~raw
  Pomegranate|pomegranates~raw ; Dates, medjool|dates~medjool ; Blueberries|blueberries~raw ; Raspberries|raspberries~raw ; Plum|plums~raw
  Cherries|cherries~sweet~raw ; Clementine|clementines~raw ; Watermelon|watermelon~raw ; Kiwi|kiwifruit~green~raw ; Banana|bananas~raw
  Nectarine|nectarines~raw ; Raisins|raisins~seedless ; Papaya|papayas~raw ; Peach|peaches~raw ; Mango|mangos~raw ; Pear|pears~raw
  Lime|limes~raw ; Figs|figs~raw
condiment: Soy sauce|soy sauce~made from soy and wheat~(shoyu) ; Chicken broth|soup~chicken broth~ready-to-serve ; Ketchup|catsup
  Hot sauce|sauce~ready-to-serve~pepper or hot ; Teriyaki sauce|sauce~teriyaki~ready-to-serve ; Mustard, yellow|mustard~prepared~yellow
  Sriracha|sauce~hot chile~sriracha ; Balsamic vinegar|vinegar~balsamic ; Vinegar|vinegar~distilled ; BBQ sauce|sauce~barbecue
drink: Apple juice|apple juice~canned or bottled~unsweetened~without added ascorbic acid ; White wine|alcoholic beverage~wine~table~white
  Grape juice|grape juice~canned or bottled~unsweetened~without added ascorbic acid ; Green tea|beverages~tea~green~brewed~regular
  Protein shake, ready-to-drink (SlimFast)|beverages~protein~shake~ready-to-drink ; Cranberry juice|cranberry juice~unsweetened
  Hot chocolate|beverages~chocolate-flavor beverage mix~prepared with whole milk ; Coconut water|nuts~coconut water~(liquid from coconuts)
  Vodka / spirits, 80 proof|alcoholic beverage~distilled~all~80 proof ; Lemonade|beverages~lemonade~frozen concentrate~prepared with water
  Diet cola|beverages~carbonated~low calorie~cola or pepper-type ; Coffee, black|beverages~coffee~brewed~prepared with tap water
  Espresso|beverages~coffee~brewed~espresso~restaurant-prepared ; Tea, black|beverages~tea~black~brewed~prepared with tap water
  Energy drink (Red Bull)|beverages~energy drink~red bull ; Ginger ale|beverages~carbonated~ginger ale ; Orange juice|orange juice~raw
  Red wine|alcoholic beverage~wine~table~red ; Beer|alcoholic beverage~beer~regular~all ; Light beer|alcoholic beverage~beer~light
  Cola|beverages~carbonated~cola~regular ; Water|water~bottled~generic
""")
# Phase 18 W1 universe staples; off-plan flags check both name and SR description.
UNIVERSE_STAPLES = _parse_table("""
vegetable: Sweet potato leaves, cooked|sweet potato leaves, cooked, steamed, without salt ; Nopales, cooked|nopales~cooked~without salt
  Yardlong beans, cooked|yardlong bean, cooked, boiled, drained, without salt ; Water chestnuts, raw|waterchestnuts, chinese, (matai), raw
  Soybean sprouts, cooked|soybeans, mature seeds, sprouted, cooked, steamed ; Chinese broccoli (gai lan), cooked|broccoli, chinese, cooked
  Daikon, cooked|radishes, oriental, cooked, boiled, drained, without salt ; Bamboo shoots, canned|bamboo shoots, canned, drained solids
  Callaloo (amaranth leaves), cooked|amaranth leaves, cooked~without salt ; Mung bean sprouts, raw|mung beans, mature seeds, sprouted, raw
  Red cabbage, cooked|cabbage, red, cooked, boiled, drained, without salt ; Pumpkin, cooked|pumpkin, cooked, boiled, drained, without salt
  Napa cabbage, cooked|cabbage, chinese (pe-tsai), cooked~without salt ; Rutabaga, cooked|rutabagas, cooked, boiled, drained, without salt
  Snow peas, cooked|peas, edible-podded, boiled, drained, without salt ; Kohlrabi, cooked|kohlrabi, cooked, boiled, drained, without salt
  Shiitake mushrooms, cooked|mushrooms, shiitake, cooked, without salt ; Celeriac, cooked|celeriac, cooked, boiled, drained, without salt
  Turnips, cooked|turnips, cooked, boiled, drained, without salt ; Dandelion greens, cooked|dandelion greens, cooked~without salt
  Bitter gourd, cooked|balsam-pear~pods~cooked~without salt ; Leeks, cooked|leeks~cooked, boiled, drained, without salt
  Okra, cooked|okra, cooked, boiled, drained, without salt ; Chayote, cooked|chayote~fruit~cooked~without salt ; Basil, fresh|basil, fresh
  Lotus root, cooked|lotus root~cooked~without salt ; Cilantro, fresh|coriander (cilantro) leaves, raw ; Jicama, raw|yambean (jicama), raw
  Lemongrass|lemon grass (citronella), raw ; Grape leaves, raw|grape leaves, raw ; Wakame seaweed|seaweed, wakame, raw
  Tomatillos, raw|tomatillos, raw ; Watercress, raw|watercress, raw ; Fennel, raw|fennel, bulb, raw ; Parsley, fresh|parsley, fresh
  Mint, fresh|spearmint, fresh
dairy: Queso fresco|cheese, fresh, queso fresco ; Gouda cheese|cheese, gouda
carb: Fava beans, cooked|broadbeans (fava beans), mature seeds, cooked, boiled, without salt ; Hominy, canned|hominy, canned, white
  Mung beans (moong dal), cooked|mung beans, mature seeds, cooked, boiled, without salt ; Green plantain, boiled|plantains, green, boiled
  Black gram (urad dal), cooked|mungo beans, mature seeds, cooked, boiled, without salt ; Millet, cooked|millet, cooked
  Black-eyed peas, cooked|cowpeas, common~mature seeds, cooked, boiled, without salt ; Breadfruit|breadfruit, raw
  Adzuki beans, cooked|beans, adzuki, mature seeds, cooked, boiled, without salt ; Soba noodles, cooked|noodles, japanese, soba, cooked
  Pigeon peas (toor dal), cooked|pigeon peas~mature seeds~cooked~without salt ; Teff, cooked|teff, cooked
  Split peas, cooked|peas, split, mature seeds, cooked, boiled, without salt
  Chapati (roti)|bread, chapati or roti, plain, commercially prepared ; Buckwheat groats (kasha), cooked|buckwheat groats, roasted, cooked
  Yam, cooked|yam, cooked, boiled, drained, or baked, without salt
fruit: Jackfruit, raw|jackfruit, raw ; Asian pear|pears, asian, raw ; Guava|guavas, common, raw ; Tamarind|tamarinds, raw
  Lychee|litchis, raw
protein: Octopus, cooked|mollusks~octopus~common~cooked~moist heat ; Herring, cooked|fish, herring, atlantic, cooked, dry heat
  Goat, roasted|game meat, goat, cooked, roasted ; Natto|natto
""")
EXTRA = [
    ('oat-milk', 'Oat milk (barista style)', 'dairy-free', {'kcal': 60, 'protein': 1.0, 'carbs': 7.0, 'fat': 3.0, 'fiber': 0.8}, [{'label': '1 cup', 'grams': 240}, {'label': '1 fl oz', 'grams': 30}], 'Oatly Barista label'),
    ('oat-milk-latte', 'Oat milk latte (12 oz)', 'drink', {'kcal': 37, 'protein': 0.9, 'carbs': 4.8, 'fat': 1.4, 'fiber': 0.5}, [{'label': '1 latte (12 oz)', 'grams': 355}, {'label': '1 small (8 oz)', 'grams': 240}], 'her food log, Koatji oat milk'),
    ('prosciutto', 'Prosciutto', 'protein', {'kcal': 250, 'protein': 26.0, 'carbs': 0.0, 'fat': 16.0, 'fiber': 0.0}, [{'label': '1 slice', 'grams': 15}, {'label': '1 oz', 'grams': 28.35}], 'typical deli label'),
    ('guacamole', 'Guacamole', 'fat', {'kcal': 150, 'protein': 2.0, 'carbs': 8.0, 'fat': 13.0, 'fiber': 6.0}, [{'label': '2 tbsp', 'grams': 30}, {'label': '1/4 cup', 'grams': 60}], 'typical label'),
    ('kombucha', 'Kombucha', 'drink', {'kcal': 13, 'protein': 0.0, 'carbs': 3.0, 'fat': 0.0, 'fiber': 0.0}, [{'label': '1 bottle (16 oz)', 'grams': 480}, {'label': '1 cup', 'grams': 240}], "GT's label"),
    ('bone-broth-protein', 'Bone broth protein, Paleovalley (collagen — does not count toward protein target)', 'supplement', {'kcal': 421, 'protein': 68.4, 'carbs': 2.6, 'fat': 10.5, 'fiber': 0.0}, [{'label': '1 scoop', 'grams': 19}], 'her Paleovalley label: 80 kcal, 13 g protein per 19 g scoop'),
    ('avocado-mayo-primal', 'Avocado oil mayo, Primal Kitchen', 'fat', {'kcal': 714, 'protein': 0.0, 'carbs': 0.0, 'fat': 78.6, 'fiber': 0.0}, [{'label': '1 tbsp', 'grams': 14}], 'her Primal Kitchen label: 100 kcal, 11 g fat per tbsp'),
    ('om-hot-chocolate-mix', 'Om mushroom hot chocolate mix', 'drink', {'kcal': 375, 'protein': 12.5, 'carbs': 75.0, 'fat': 6.3, 'fiber': 25.0}, [{'label': '1 tbsp', 'grams': 8}], 'her Om label: 30 kcal per 8 g'),
    ('fruit-pouch', 'Fruit pouch, pear or banana base (3.5 oz)', 'fruit', {'kcal': 71, 'protein': 0.5, 'carbs': 17.0, 'fat': 0.0, 'fiber': 2.0}, [{'label': '1 pouch', 'grams': 99}], 'typical apple-free pouch label'),
]
DAIRY = re.compile(r"\b(milk|cheese|yogurt|butter|cream|whey|ghee|ice cream|cheesecake|latte|cappuccino|alfredo|ricotta|feta|brie|mozzarella|parmesan|cheddar|provolone|swiss|pudding|frozen yogurt|hot chocolate|chocolate milk)\b", re.I)
DAIRY_OK = re.compile(r"\b((?:almond|oat|soy|coconut) milk (?:latte|cappuccino)|almond milk|oat milk|soy milk|coconut milk|coconut water|peanut butter|almond butter|cashew butter|sesame butter|sunflower seed butter|cocoa butter|butternut|buttercup)\b", re.I)
GLUTEN = re.compile(r"\b(bread|bagel|muffin|croissant|bun|roll|pita|naan|flour tortilla|pancake|waffle|french toast|spaghetti|pasta|noodle|couscous|barley|farro|spelt|wheat|rye|semolina|malt|bulgur|cracker|pretzel|cookie|brownie|cake|donut|pie|cinnamon|pop-tart|ramen|lo mein|dumpling|pierogi|sandwich|burger|pizza|burrito|quesadilla|enchilada|egg roll|spring roll|corn dog|mac|macaroni|lasagna|ziti|gnocchi|biscuit|cornbread|granola|cheerios|corn flakes|cream of wheat|beer|soy sauce|teriyaki|fish sticks|breaded|fried chicken|chicken nuggets|chicken tenders|onion rings|mozzarella sticks|crab cake|meatball|meatloaf|pot pie|gyro|sub |toast|graham|goldfish|rice krispies|oatmeal cookie|oreo|kit kat|falafel|shepherd)\b", re.I)
GLUTEN_OK = re.compile(r"\b(rice noodles|corn tortilla|rice cake|buckwheat|quinoa|gluten-free)\b", re.I)
APPLE = re.compile(r"\bapple", re.I)
FLAG_OVERRIDES = {
    'half-and-half': ['dairy'], 'croissant': ['gluten', 'dairy'], 'cornbread': ['gluten', 'dairy'],
    'french-toast': ['gluten', 'dairy'], 'egg-noodles-cooked': ['gluten'], 'saltine-crackers': ['gluten'],
    'mashed-potatoes': ['dairy'], 'cheesecake': ['dairy', 'gluten'], 'm-m-s': ['dairy'], 'pop-tart': ['gluten', 'apple'],
    'cheeseburger-fast-food': ['gluten', 'dairy'], 'taco-beef': ['dairy'], 'egg-mcmuffin': ['gluten', 'dairy'],
    'breakfast-burrito': ['gluten', 'dairy'], 'clam-chowder': ['dairy'], 'chicken-parmesan': ['dairy', 'gluten'],
    'overnight-oats': ['dairy'],
}

def flags(name: str) -> list[str]:
    out = ["apple"] if APPLE.search(name) else []
    if GLUTEN.search(name) and not GLUTEN_OK.search(name): out.append("gluten")
    return out + (["dairy"] if DAIRY.search(DAIRY_OK.sub(" ", name)) else [])
def _csv(name):
    with open(f"{SR}/{name}.csv", newline="") as f: yield from csv.DictReader(f)
def pick(foods, keywords):
    kws = [k.lower() for k in keywords]
    hits = sorted((len(d), fid, d) for fid, d in foods.items() if all(k in d.lower() for k in kws))
    return (hits[0][1], hits[0][2]) if hits else None
def with_default(ports, index): return [dict(p, isDefault=True) if i == index else p for i, p in enumerate(ports)]
def slug(s): return re.sub(r"(^-|-$)", "", re.sub(r"[^a-z0-9]+", "-", s.lower()))

def load():
    group = {r["id"]: r["description"] for r in _csv("food_category")}
    foods, categories = {}, {}
    for r in _csv("food"):
        foods[r["fdc_id"]], categories[r["fdc_id"]] = r["description"], group.get(r["food_category_id"])
    nutrients = defaultdict(dict)
    for r in _csv("food_nutrient"):
        if key := NUTRIENTS.get(r["nutrient_id"]):
            nutrients[r["fdc_id"]][key] = float(r["amount"])
    units, portions = {r["id"]: r["name"] for r in _csv("measure_unit")}, defaultdict(list)
    for r in _csv("food_portion"):
        unit = units.get(r["measure_unit_id"], "")
        parts = [r["amount"].rstrip("0").rstrip("."), "" if unit == "undetermined" else unit,
                 (r.get("portion_description") or "").strip(), (r.get("modifier") or "").strip()]
        label = re.sub(r"\s+", " ", " ".join(p for p in parts if p)).strip()
        try:
            grams = float(r["gram_weight"])
        except ValueError:
            continue
        if grams > 0 and label:
            portions[r["fdc_id"]].append({"label": label, "grams": round(grams, 1)})
    return foods, nutrients, portions, categories

_PORTION_WEIGHTS = [
    (r"\bmedium\b", -4), (r"\b(tbsp|tablespoon)\b", -4), (r"\b(tsp|teaspoon)\b", -3),
    (r"\b(large|small|slice|piece|each|unit|cup|oz|scoop|egg)\b", -2),
    (r"mashed|pureed|chopped|diced|sliced|shredded|yield|nlea|about|approx", 3)]
def portion_rank(label):
    lower = label.lower()
    return (sum(w for p, w in _PORTION_WEIGHTS if re.search(p, lower)) - int(bool(re.match(r"1 ", lower)))) * 100 + min(len(lower), 60)

def default_index(ports, kcal100, cat, override=None):
    if override is not None:
        return next(i for i, p in enumerate(ports) if p["label"] == override)
    cap, floor = SERVING_KCAL.get(cat, SERVING_KCAL_OTHER), SERVING_KCAL_FLOOR.get(cat, 0)
    kcal = [kcal100 * p["grams"] / 100 for p in ports]
    order = sorted(range(len(ports)), key=lambda i: portion_rank(ports[i]["label"]))
    if inside := [i for i in order if floor <= kcal[i] <= cap]:
        return inside[0]
    if under := [i for i in order if kcal[i] <= cap]:
        return max(under, key=lambda i: ports[i]["grams"])
    return min(range(len(ports)), key=lambda i: ports[i]["grams"])

def recipe_row(foods, nutrients, recipe):
    total, sums, names = 0.0, defaultdict(float), []
    for grams, kws in recipe.parts:
        if not (hit := pick(foods, kws)):
            return None
        fid, desc = hit
        for k in MACROS:
            sums[k] += nutrients.get(fid, {}).get(k, 0.0) * grams / 100
        total += grams
        names.append(f"{grams} g {desc}")
    return "recipe: " + " + ".join(names), {k: round(sums[k] * 100 / total, 1) for k in MACROS}

def main():
    foods, nutrients, portions, categories = load()
    out, misses, seen, staples = [], [], set(), {name for name, _, _ in UNIVERSE_STAPLES}
    for name, cat, kws in CURATED + UNIVERSE_STAPLES:
        sid = slug(name)
        if isinstance(kws, Recipe):
            if not (row := recipe_row(foods, nutrients, kws)):
                misses.append((name, kws.parts))
                continue
            seen.add(sid)
            desc, per100 = row
            out.append({"id": sid, "name": name, "category": cat, "sr": desc, "per100g": per100,
                        "portions": with_default(kws.portions, 0), "flags": FLAG_OVERRIDES.get(sid, flags(name))})
        else:
            hit = pick(foods, kws)
            n = nutrients.get(hit[0], {}) if hit else {}
            if not hit or "kcal" not in n or "protein" not in n:
                misses.append((name, kws))
                continue
            fid, desc = hit
            sid = f"{sid}-2" if sid in seen else sid
            seen.add(sid)
            ports = portions.get(fid, [])[:8] or [{"label": "1 oz", "grams": 28.35}]
            out.append({"id": sid, "name": name, "category": cat, "sr": desc, "fdcId": int(fid),
                        "srCategory": categories.get(fid), "per100g": {k: round(n.get(k, 0.0), 1) for k in MACROS},
                        "portions": with_default(ports, default_index(ports, n["kcal"], cat, DEFAULT_OVERRIDES.get(sid))),
                        "flags": FLAG_OVERRIDES.get(sid, flags(f"{name} {desc}" if name in staples else name))})
        print(f"{name:40s} -> {desc[:90]}", file=sys.stderr)
    out.extend({"id": sid, "name": name, "category": cat, "sr": f"label: {src}", "per100g": p100,
                "portions": with_default(ports, default_index(ports, p100["kcal"], cat)), "flags": flags(name)}
               for sid, name, cat, p100, ports, src in EXTRA)
    if misses:
        print(f"\nMISSES ({len(misses)}):", file=sys.stderr)
        [print("  ", m, file=sys.stderr) for m in misses]
        sys.exit(1)
    print(f"\n{len(out)} foods", file=sys.stderr)
    json.dump(out, sys.stdout, ensure_ascii=False, separators=(",", ":"))
if __name__ == "__main__": main()
