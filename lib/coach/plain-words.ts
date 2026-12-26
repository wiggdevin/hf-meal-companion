/**
 * The words that a generated card may use without a food lookup: everyday, planning and training words that name no food.
 * The list is closed on purpose. A word that is not here is looked up, and a card with a word that nobody can place is not shown.
 * Leave out a word that is also a food, a brand or a dish ("dip", "wrap", "roll", "bar", "greens", "scrambled").
 */
const words = (text: string) => text.trim().split(/\s+/);

/** Base words. Their plain endings count too: "plans", "planned", "planning", "easily", "stories". */
const BASE = new Set(words(`
  a ab abdominal abductor ability able about above abroad abs absence absolute accept access accident accomplish accord account accurate
  accurately accuse ache achievable achieve achievement achilles across act active activity actor actual actually adapt adaptation add
  additional address adductor adjust adjustable admin admire admit adopt adult advance advantage adventure adventurous advice advise aerobic
  affair affect afford afraid after afternoon afterward afterwards again against age agency agenda agility ago agree agreement ahead aid aim
  air airport aisle alarm album aldi alert alike alive all allergen allergic allergy allocate allow almost alone along alongside
  alphabet already alright also alter alternate alternative although always am amaze amazing amazon ambition ambitious among amount amrap an
  anaerobic anchor and angle angry animal ankle anniversary announce annoy annual another answer anti anticipate antioxidant anxiety anxious
  any anybody anyone anything anyway anywhere apart apartment apologize apology app apparent appeal appear appetite apply appointment
  appreciate approach approve approximate april arch architect are area argue argument arise arm army around arrange arrival arrive arrow
  art article artist as ashamed aside ask asleep aspect assemble assembly assess assessment assign assist assistant associate association
  assume assure at ate athlete atmosphere attach attack attempt attend attention attitude attract august author authority auto automatic
  automatically autumn available average avoid awake award aware away awesome awful awkward axis baby back backfire background backoff
  backpack backstroke backup backward bacteria bad badge badly bag bake balance ban band bank barbell bare barefoot barely bargain barrier
  base baseball baseline basement basic basically basis basket basketball batch bath bathroom battery battle be beach bear beat beautiful
  beauty became because become bed bedtime been before beforehand beg began begin beginner begun behave behavior behaviour behind being
  believe bell belly belong below belt bench bend beneath benefit besides best bet betray better between beyond bicep bicycle big bigger
  biggest bike biking bill billion bind bioavailability bird birth birthday bit bitter blame blank blanket blast blend blender blind bloated
  bloating block blog blood blow blur board boat body bodybuilding bodyfat bodyweight boil bold bone bonus book boot bootcamp border bore
  bored boredom boring borrow boss both bother bottle bottom bought bouldering bounce boundary bowl box boxing boy brace bracing brain brake
  branch brand brave break breakdown breakfast breakthrough breaststroke breath breathe breathing breeze bridge brief bright brighter
  brilliant bring broad broadcast broke broken brother brought browse brunch brush bubble buddy budget buffer build builder building built
  bulgarian bulk bump bunch burden burn burpee burst bury bus busier busiest business busy but button buy buyer by bye cabin cable cadence
  caffeine calcium calculate calendar calf call calm calmer calorie calves came camera camp campaign campus can cancel candidate cannot
  capable capacity capital captain capture car carb carbohydrate card cardio care career careful cargo carpet carry carryover cart carve
  case cash cast castle casual catch category cause cave cease ceiling celebrate celebration cell cent center central centre century
  ceremony certain certificate chain chair chalk challenge champion chance change channel chapter character characteristic charge chart
  chase chat cheap cheaper cheapest cheat check checklist checkout cheer cheerful chef chest chief child childhood children chill chin
  chinup choice choke cholesterol choose chose chosen christmas chronic chunk cinema circle circuit circumstance citizen city civil claim
  clarify clarity class classic classical clause clean cleaner cleaning cleanup clear clerk clever click client climate climb climber
  climbing clinic clinical clock close closer closest closet cloth clothes clothing cloud clue clumsy clutter coach coast code cold colder
  collapse colleague collect collection college color colorful colour colourful column combination combine combo come comeback comedy
  comfort comfortable comfortably comforting command comment commercial commission commit commitment committee common communicate
  communication community commute commuter companion company comparable compare comparison compensate compete competition competitive
  complain complaint complement complete complex complicated complication compliment component compose compromise compute computer
  concentrate concentration concentric concept concern concert conclude conclusion conclusive concrete condition conditioning conduct
  conference confess confidence confident confine confirm conflict confront confuse confused confusion congrats congratulations connect
  connection conscious consecutive consequence conservative consider considerable consist consistency consistent constant constipated
  constipation constraint construct construction consult consultant consume consumer contact contain container content contest context
  continue contraction contrast contribute contribution control convenience convenient convention conversation convert convince cook cooker
  cool cooldown cooperate coordinate cope copilot copy core corner corporate correct correction cost costco cosy cotton cough could council
  count counter country county couple coupon courage courageous course court cousin cover coverage cowork cozy crack craft cramp crash
  craving crawl crazy create creation creative creep crept cricket crime crisis critic critical criticism cross crossfit crossover
  crosstrain crowd crowded crucial cruel cruise crunchy crush cry cube cue culture cup cupboard cure curiosity curious curl current
  currently curtain curve cushion custom customer cut cycle dad daily damage damp dance dancing danger dare dark darker dash data database
  daughter dawn day daylight dead deadlift deadline deal dealer dear death debate debt decade deceive december decide decision declare
  decline decorate decrease dedicate deed deep deeper defeat defend deficit define definite definitely definition defrost degree delay
  delete deliberate delicate delicious delight deliver delivery deload delt demand demonstrate deny department departure depend dependent
  deposit depress depressed depth derive descent describe deserve design desire desk desktop desperate despite dessert destination destroy
  detail detect determination determine develop development device devote diabetes dialog dialogue diarrhea diary dice dictate did diet
  dietary dietician dietitian differ difference different difficult digest digestibility digestion digital dignity dimension dinner
  dinnertime diploma direct direction dirty disappear disappoint disappointment disaster discipline discount discourage discover discovery
  discuss discussion disease dish dismiss display dispose dispute disrupt distance distinct distract distraction distribute district disturb
  divide dizziness dizzy do doctor document documentation does doing dollar domestic dominate donate done door doorstep dose dot double
  doubt down downhill downstairs downtown downward dozen draft drag drain drama dramatic drank draw drawback drawer dread dream drift drill
  drills drink drive driven drizzle drop dropset drove drown drunk dry dual due dull dumbbell dump duration during dust duty dying dynamic
  each eager ear earlier earliest early earn earth ease easier easiest east eastern easy eat eaten eccentric eccentrics echo economic
  economy edge edit edition editor educate education effect effective efficient efficiently effort effortless eight either elbow elderly
  elect electric electrolyte electronic elegant element elevator eleven eliminate elliptical else elsewhere email embarrass embarrassed
  embrace emerge emergency emom emotion emotional emphasis emphasize employ employee employer emptier empty enable encounter encourage
  encouragement encouraging end endless endurance enemy energised energized energizing energy engage engine engineer enhance enjoy enjoyable
  enormous enough enter enterprise entertain entertainment enthusiasm enthusiastic entire entirely entrance entries entry envelope
  environment equal equipment era error escape especially essay essential establish estate estimate etc ethic evaluate evaluation eve even
  evening evenly event eventual ever every everybody everyday everyone everything everywhere evidence evident evil evolve exact exam
  examination examine example exceed excellent except excite excitement exciting exclude exclusive excuse execute executive exercise exhaust
  exhausted exhausting exhaustion exhibit exist existence existing exit expand expansion expect expectation expense expensive experience
  experiment expert explain explanation explicit explore expose exposure express expression extend extension extensions external extra
  extract extreme eye eyebrow fabric face facility fact factor faculty fade fail failure faint fair fairness faith fake fall fallback fallen
  false fame familiar family famous fan fancy fantastic fantasy far fare farewell farmer farther fascinate fashion fast faster fastest fat
  fatal fate father fatigue fault favor favorite favour favourite fear feasible feature february fee feed feedback feel feet fell fellow
  felt female fence festival fetch fever few fewer fiber fibre fiction field fierce fifteen fifth fifty fight figure file fill filling film
  filter final finance financial find fine finger finish fire firework firm first fist fit fitbit fitness fitter five fix fixture flag flash
  flat flavor flavorful flavour flavourful flaw flee flexibility flexible flexion flexor flight flip float flood floor flow flu fluctuate
  fluctuation fluid foam focus fog fold folder folk follow fond food foot football footwear for force forearm forecast foreign forever
  forget forgive forgot forgotten fork form formal format former formula fortnight fortunate fortunately forty forward fought found
  foundation founder four fourth fraction fragile frame framework free freedom freelance freestyle freeweights freeze freezer freezing
  frequency frequent fresh fresher friday fridge friend friendly friendship fright frighten from front frozen fruit frustrate frustrated
  frustrating frustration fryer ftp fuel fulfil full fuller fullness fully fun function functional fund fundamental funny furniture further
  furthermore fuss fussy future gadget gain gait gallery gamble game gang gap garage garbage garden gardening garmin garnish gas gate gather
  gave gaze gear gender general generate generation generous generously genius genre gentle gentleman gentler gently genuine genuinely
  gesture get ghost giant gift girl give given glad glance glass glimpse global glory glove glucose glute glycogen go goal goblet goes going
  golf gone good goodbye goodness gossip got gotten government governor grab grace grade gradual gradually graduate gram grand grandfather
  grandma grandmother grandpa grant graph grappling grass grateful gratitude grave great greater greet greeting grew grill grind grip
  gripping grocery groin gross group groups grow grown growth guarantee guard guardian guess guest guidance guide guideline guilt guilty
  guitar gut guy gym gymnast gymnastics habit habitual had hair halal half halftime halfway hall halloween hallway halve hammer hamstring
  hand handbag handful handle handstand handwriting handy hang happen happier happiest happiness happy hard harder hardest hardly harm
  harmful harmony harsh has haste hate haul haunt have hazard he head headache headline headquarters headstand headwind heal health
  healthcare healthier healthiest healthy hear heard heart heartburn hearty heat heaven heavier heaviest heavy height held hello helmet help
  helpful here hero hesitate hey hi hidden hide high higher highest highlight highway hike hiker hill him himself hinge hint hip hire his
  historic historical history hit hobby hockey hold hole holiday home homemade hometown homework honest honesty honor honour hook hope
  hopefully horizon hormone horrible horse hospital host hostel hot hotel hotter hour house household housework housing how however huddle
  huge human humble humid humor humour hundred hunger hungrier hungriest hungry hunt hurry hurt husband hydrate hydration hype hypertrophy i
  icon idea ideal identical identify identity if ignore ill illness illustrate image imaginary imagination imagine imitate immediate immune
  impact implement implication imply import importance impose impossible impress impression impressive improve improvement impulse in
  inability inactive inbox inch incident incline include increase incredible incredibly indeed independence independent index indicate
  indication indicator indigestion indirect individual indoor indoors industry inevitable infection inflammation influence inform informal
  information ingredient initial initiative injured injury inner innocent innovation input inquiry ins insert inside insight insist insomnia
  inspect inspiration inspire instacart install instance instant instantly instead institute institution instruct instruction instructor
  instrument insulin insurance intake integrate intellectual intelligence intelligent intend intense intensity intention interact
  interaction interactive interesting interfere interim interior intermediate intermittent internal international internet interpret
  interrupt interruption intersection interval intervene interview intimate into intolerance intra introduce introduction invent invention
  invest investigate investigation investment invisible invitation invite involve iphone iron ironic irregular irritate irritated is island
  isolate isolation isometric issue it item its itself jacket jados january jar jealous jerk jet jetlag job jog jogger join joint joke
  journal journalist journey joy judge judgement judgment judo juicy july jump jumpy junction june jungle junior just justice justify karate
  kayak kayaking kcal keen keep kept keto kettle kettlebell key keyboard kick kickboxing kid kilo kilogram kilometer kilometre kilos kind
  kindly kindness king kingdom kit kitchen knee kneel knees knew knife knit knock knot know knowledge known kosher kroger label labor
  laboratory labour lack lad ladder lag laid lake lamp land landmine landscape lane language lap laptop large larger largest last lat late
  later lateral latest latter laugh laughter launch laundry law lawn lawyer lay layer layout lazy lead leader leadership leaf leafy leak
  lean leaner leanest leap learn least leave lecture led left leftover leg legal legend leisure lend length lens lent less lesson let letter
  level liberal liberty library licence license lid lie life lifestyle lifetime lift lifter ligament lighten lighting like likelihood limb
  limit limitation line linger lip liquid list listen liter literally literature litre little live load loan lobby local location lock
  lockout log logic logical loneliness lonely long longer longest look loop loose loosen looser lord lorry lose loss lost lot loud louder
  lounge love lovely low lower lowest loyal luck luckily lucky luggage lunch lunchtime lung lunge lunges luxury lying machine macro
  macronutrient mad made magazine magic magnesium mail mailbox main mainstream maintain maintenance major majority make male mall man manage
  manageable mandatory manner manual manufacture many map marathon march margin marinate marine mark market marriage married marry martial
  mass massage massive master mat match mate material math maths matter mature maximise maximize maximum may maybe mayor me meal mealtime
  mean meaningful meant meantime meanwhile measure mechanic mechanical mechanism media medical medication medicine meditate meditation
  medium meet meeting meetup meh melody member membership memo memorable memorize memory men meniscus mental mention mentor menu mere merely
  merge merit mesocycle mess message messy met metabolic metabolism metal metcon meter method metre microcycle micronutrient microwave mid
  midday middle midfoot midnight midsole midway midweek might mild mile milestone military milligram milliliter million mind mindful mindset
  mine mineral minimal minimise minimize minimum minister minor minority minute miracle mirror miserable misery mislead miss missing mission
  mistake misunderstand mix mobile mobility mode model moderate moderately moderation modern modest modification modify moist moisture mom
  moment momentum monday money monitor monk month monthly mood moral more moreover morning most mostly motel mother motion motivated
  motivation motor motorbike mount mountain mouse mouth mouthful mouthwatering move movement movie much muddy mudrun mug multi multiple
  multiply multitask mum murder muscle muscular museum music musical musician must mutual my myself mystery myth nail naked name nap
  narrative narrow narrower nasty nation national nationwide native natural naturally nature nausea nauseous near nearby nearer nearest neat
  necessarily necessary necessity neck need needle negative negatives neglect negotiate neighbor neighborhood neighbour neither nephew nerve
  nervous net network neutral never nevertheless new newborn newcomer newer newest news newspaper next nice nicer niece night nightmare nine
  ninety no nobody nod noise noisy nominate non none nonetheless nonsense noon nope nor normal normally north northern nose not notable note
  notebook nothing notice noticeable noticeably notification notion novel novelty november now nowadays nowhere nudge nuisance numb number
  numerous nurse nursery nutrient nutrition nutritional nutritionist obey object objective obligation oblique obliques observation observe
  obsess obstacle obtain obvious obviously occasion occasional occupation occupy occur ocean october odd oddly of off offence offense offer
  office officer official offline offset often ok okay old older omega on once one ongoing online only onto onward open openly opera operate
  operation operator opinion opponent opportunity oppose opposite opposition optimal optimise optimism optimistic optimize option optional
  or oral orbit order ordinary organic organisation organise organization organize origin original originally other otherwise ought ounce
  our oura ours ourselves out outcome outdoor outdoors outfit outlet outline outlook output outside outstanding oven over overall overcome
  overdo overdone overdue overeat overhaul overhead overlap overload overlook overly overnight overseas oversee overspend overthink overtime
  overtrain overtrained overtraining overview overwhelm overwhelmed owe own owner ownership pace pack package packaging packed packet paddle
  page paid pain painful painless paint painting pair palace pale paleo palm pan panel panic pantry paper parade paragraph parallel parent
  park parkour part partial partially participant participate participation particular particularly partly partner partnership party pass
  passage passenger passion passionate passive password past patch path pathway patience patient patiently patrol pattern pause pavement pay
  payday payment peace peaceful peak pec peckish pecs peculiar pedal peel peer peloton pen penalty pencil pension people per perceive
  percent percentage perception perfect perfection perform performance perhaps period permanent permission permit persist persistence
  persistent person personal personality personally perspective persuade pescatarian pet phase phenomenon phew philosophy phone photo phrase
  physical physically physician physio physiotherapist physique piano pick pickup picky picture piece pilates pile pillow pilot pinch
  pioneer pipe pistol pit pitch pity pivot place plain plan planet plank planner plant plastic plate plateau platform play player playful
  playlist pleasant please plentiful plenty plot plug plus plyo plyometric plyometrics poem poet poetry point policy polite politely
  political politics poll pollution pool poor poorer popular popularity population portable portion portrait pose position positive
  positively possess possession possibility possible post posterior postpone posture postworkout pot potassium potential potentially pound
  poverty power powerful powerlifter powerlifting practical practically practice practise praise pray pre precious precise precisely
  precision predict predictable prefer preference pregnancy pregnant prehab preheat prejudice preliminary premade premium prep preparation
  prepare presence present presentation preserve president press pressure presumably pretend pretty prevent prevention previous previously
  preworkout price pride primary principal principle print printer prior prioritise prioritize priority prison prisoner privacy private
  privilege prize probability probable probably problem procedure proceed process producer product productive productivity profession
  professional professor profile profit profound program programme progress progression prohibit project prolong prominent promise promote
  promotion prompt promptly pronated prone pronounce proof proper proportion proposal propose prospect protect protection protein protest
  protocol proud prove provide provision psychological psychology public publication publicity publish publix pull pulldown pulldowns pullup
  pulse pump punctual puncture punish pupil purchase purely purpose pursue push pushup put puzzle quad quadriceps quads qualification
  qualify quality quantity quarrel quarter queen query question queue quick quicker quickest quiet quieter quietest quietly quit quite quote
  race racing radiator radical radio rage rail railway rain rainbow raincoat rainy raise ramp ran random range rank rapid rapidly rare
  rarely rate rather rating ratio rational rave re reach react reaction read reader readily readiness ready real realise realistic
  realistically reality realization realize really rear reason reasonable reassure rebuild recall receipt receive receiver recent recently
  reception recharge recipe reckon recognise recognition recognize recommend recommendation recommit recomp reconsider record recover
  recovery recreation recruit recumbent recycle redo reduce reduction refeed refer reference reflect reflection reflux reform refresh
  refreshing refrigerate refrigerator refuel refund refusal refuse regain regard regarding regardless region register registration regret
  regular regulate regulation rehab reheat reinforce reject relate relation relationship relative relatively relax relaxation release
  relevant reliable relief relieve religion religious relocate reluctant rely remain remainder remark remarkable remedy remember remind
  reminder remote removal remove renew rent rental rep repair repeat repeatable repeatedly repetition replace replacement reply report
  representative reputation request require rescue research researcher resemble resent reservation reserve reset resident resilience
  resilient resist resistance resolution resolve resort resource respect respond responsibility responsible responsive rest restart
  restaurant restless restoration restore restrain restrict restriction result resume retail retire retirement retreat retrieve return
  reunion reveal revenge reverse review revise revision revolution reward rework rhythm ribbon rich richer ridden ride ridiculous right
  rightly ring rinse riot ripped rise risen ritual rival river road roadmap roadside roam rob robot robust rode role roller rom romance
  romanian romantic roof room roommate root rope rotate rotation rotator rough rougher roughly route routine row rower rowers rubbish
  rucking rucksack rude rugby ruin rule rumor run runaway runner rural rush rusty sacrifice sad saddle sadly safe safely safer safety
  safeway said sail salary sale same sample sand sat satisfaction satisfied satisfying saturday saute save saving savory savoury
  saw say scale scan scap scapula scare scared scary scenario scene schedule scheme scholar school science scientific scientist scissors
  scoop scope score scoreboard scratch scream screen screenshot script sea seal search season seasonal seat second secondary secondhand
  secret secretary section sector secure security see seek seem seen segment select selection self selfish semester semi send senior
  sensation sense sensible sensitive sensitivity sent sentence separate september sequence series serious servant serve server service
  serving session set setting settle settlement seven seventh several severe shade shadow shall shallow shame shape share sharp sharpen
  sharper sharply shed sheet shelf shelter shift shin shine shins shiny ship shirt shock shoe shoot shop shopper shopping shore short
  shortage shortcut shorten shorter shortest shortly shorts should shoulder shout show shower shown shrink shrug shut shuttle shy sibling
  sick side sidestep sidewalk sigh sight sign signal signature significant silence silent silly silver similar simmer simple simpler
  simplest simplicity simplify simply simultaneously since sincere sing singer single singles sink sip sister sit site sitting situation
  situp six sixth sixty size skater skating skeleton sketch skiing skill skin skinny skip sky slack slam slap sled sleep sleepy sleeve slept
  slice slide slight slip slippery slope slouch slow slowdown slower slump small smaller smallest smart smarter smell smile smoother
  smoothly snack snacky snap snatch snatches sneak snooze snore snow so soak soap soccer social society sock sodium sofa soft soften softer
  software soldier solid solitary solo solution solve some somebody somehow someone something sometime sometimes somewhat somewhere son song
  soon sooner soothe sore soreness sorrow sorry sort soul sound soundtrack source south southern spa space span spare spark sparkling speak
  speaker special specialist specially specialty specific specifically specification spectator speech speed spell spend spent sphere spicy
  spike spill spin spinal spine spirit spiritual spite splash splint split spoil spoke spoken spokesman spontaneous spoon sport sporty spot
  spotlight spotter sprain spreadsheet sprinkle sprint sprinter spur squat squeeze stabilise stability stabilize stabilizer stable stack
  stadium staff stage staircase stairmaster stairs stake stale stall stance stand standard standpoint star stare start startup starve
  starving state statement static station statistic status stay steadier steadiest steadily steady steal steam steep steer steering stem
  step stepdown stepper stepup stick sticker sticky stiff stiffness still stimulate stimulus stir stitch stomach stood stop stopwatch
  storage store storm story stove stovetop straight straightaway straightforward strain strand strange stranger strap strategic strategy
  strava streak stream street strength strengthen stress stressed stressful stretch strict stride strides strike strip stroke stroll strong
  stronger strongest strongman structure struggle stubborn stuck student studio study stuff stumble stupid style subject submit subscribe
  subscription substance substantial substitute substitution subtle subtract suburb succeed success successful such suck sudden suddenly
  suffer sufficient sufficiently suggest suggestion suit suitable suitcase suite sum summarise summarize summary summer summit sumo
  sunburn sunday sunlight sunny sunrise sunscreen sunset super superb supermarket superset supersets supervise supervisor supinated supine
  supper supplement supplier supply support supportive suppose supposedly sure surface surfing surge surgeon surgery surplus surprise
  surprised surprising surprisingly surrender surround surroundings survey survival survive suspect suspend sustain sustainable swallow swam
  swap swear sweat sweater sweaty sweep sweet swell swelling swift swim swimmer swimwear swing switch swollen swum syllable symbol
  sympathetic sympathy symptom sync synchronize synthetic system systematic tabata table tablespoon tactic taekwondo tail tailor take
  takeaway taken takeout tale talent talented talk tall tangible tangy tank tape taper tapering target task taste tasty taught teach teacher
  team teamwork tear tease teaspoon technical technician technique technology tedious teen teenager teeth telephone television tell temper
  temperature template temple tempo temporarily temporary tempt temptation tempting ten tend tendency tendon tennis tense tension tent term
  terminal terrain terrible terribly terrific terrify territory test text texture than thank thankful thankfully thanks thanksgiving that
  thaw the theater theatre their theirs them theme themselves then theory therapist therapy there therefore these they thick thicker thief
  thin thing think thinner third thirst thirsty thirty this thorough thoroughly those though thought thousand thread threat threaten three
  threshold threw thrill thrive throat throne through throughout throw thrown thrust thruster thumb thunder thursday tibialis tick ticket
  tidy tie tight tighten tighter tile till time timer timetable timid timing tiny tip tire tired tiredness title to today together toilet
  token told tolerance tolerate toll tomorrow tone tongue tonight too took tool tooth top topic topset torch tornado torso toss total
  totally touch touchy tough tougher tour tourism tourist tournament toward towards towel tower town toy trace track tracker tracking trade
  tradeoff trader tradition traditional traffic tragedy trail train trainee trainer trait transfer transform transformation transition
  translate translation transmit transparent transport transportation trap trash traumatic travel traveler traveller tray tread treadmill
  treadmills treasure treat treatment treaty tree trek trekking tremendous trend trial triathlon tribe tricep tricky trigger trim trio trip
  triumph trouble trousers truck true truly trunk trust truth try tub tube tuck tuesday tune tunnel turf turn tutor twelve twenty twice twin
  twist two type typical typically tyre ugly ultimate ultimately ultra umbrella unable unacceptable unaware uncertain uncle uncomfortable
  unconscious undecided under underestimate undergo underlying underneath understand understanding understood undertake underway underwear
  undo uneasy unemployed unexpected unexpectedly unfair unfamiliar unfinished unfit unfortunate unfortunately unhappy unhealthy uniform
  unimportant union unique unit unity universal universe university unknown unless unlike unlikely unlimited unload unlock unlogged
  unnecessary unplanned unpleasant unpredictable unrealistic unrelated unreliable unrest unstable unsuccessful unsure untick until unusual
  unwell unwilling unwind up upbeat upcoming update upgrade uphill upload upon upper upright uprising ups upset upside upstairs upward urban
  urge urgent us usage use useful useless user using usual utility utter utterly vacant vacation vacuum vague valid valley valuable value
  van vanish variable variation varied variety various vary vast veg vegan vegetable vegetarian veggie vehicle vein velocity venture venue
  verbal verify versatile version versus vertical very vessel veteran via vibe vibrant vibration vice victim victory video view viewer
  viewpoint village violence violent virtual virtually virtue virus visible vision visit visitor visual vital vitamin vivid vocabulary voice
  void volleyball volume volunteer vomit vote vs vulnerable wage waist waistline wait waiter waitress wake walk walker wall wallet walmart
  wander want wardrobe warehouse warm warmer warmest warmth warmup warn warning warrior was wash waste watch water waterproof watt wave way
  we weak weaker weakness wealth wealthy weapon wear weary weather web website wedding wednesday week weekday weekend weekly weep wegmans
  weigh weight weird welcome welfare well went were west western wet what whatever wheel when whenever where whereas whereby wherever
  whether which whichever while whisper whistle who whoever whole wholeheartedly whom whoop whose why wide wider widespread widow width wife
  will willing willingness willpower win wind windbreaker window windy winner winter wipe wire wireless wisdom wise wish with withdraw
  within without witness wod woke woken woman women won wonder wonderful word wore work worker workload workout workplace workshop workspace
  workstation world worldwide worn worry worse worship worst worth worthwhile would wound wreck wrestling wrist write writer writing written
  wrong wrote yard yawn yeah year yearly yell yep yes yesterday yet yield yoga yogi you young your yours yourself yourselves youth youthful
  zero zinc zone
`));

/** These count only as they are written: another ending would name a food ("fries", "whites", "links", "sweets"). */
const EXACT = new Set(words(`
  ai apr asap aug baked black blue bmi bmr boiled bpm brown cal cals chop chopped chopping cm cooked crisp crispy crumbled crunches dec
  diced dips diy eta faq feb flyes fri fried fry ft fyi gi golden grated green greens grilled hiit hr hrs hrv iq jan jul jun kg km lb lbs
  leaves light lighter lightest link lite mar mg mi min minced mins ml mon nov oct oz pm pr pressed prs ps purple raw red reps rir roasted
  rolling round rpe rx sec secs sept shredded sliced spread spring steamed sun tbsp tdee thu thur thurs toasted tsp tue tues tv uk
  uncooked wed white x yellow
`));

/** Everyday words that are the name of a food too. A card may use them, but each is looked up, as in a chat reply. */
const FOOD_TOO = new Set(words("alcohol alcoholic salt salty spirits sugar sugary"));

/** Short words of one or two letters that say nothing about a food. Any other ("M & Ms", "Special K") cannot be read. */
const SHORT = new Set(words(`a an as at be by do go he hi i if in is it me my no of ok on or so to up us we am pm kg lb oz mg ml cm km mi ft hr pr gi tv ai uk ps rx x vs g`));

/** Endings of a base word that name a food after all. */
const FOOD_AFTER_ALL = new Set(words(`
  shortening shortenings sweets hots stuffed stuffing stuffings seasoning seasonings coolers links seed seeds seeded seeding herring herrings bitters sprinkles minis preserves ramps
`));

const CONTRACTED = /^(?:do|does|did|ca|wo|is|are|was|were|have|has|had|should|could|would|must|need|ai)n't$/;

function stems(word: string): string[] {
  const out: string[] = [];
  const cut = (ending: string, ...instead: string[]) => {
    if (word.length > ending.length + 2 && word.endsWith(ending)) for (const end of instead) out.push(word.slice(0, -ending.length) + end);
  };
  if (/(?:s|x|z|ch|sh|o)es$/.test(word)) cut("es", "");
  cut("s", ""); cut("ies", "y"); cut("d", ""); cut("ed", ""); cut("ied", "y"); cut("ing", "", "e"); cut("ings", "", "e"); cut("ly", ""); cut("ily", "y");
  const doubled = /^(.*([bdglmnprt]))\2(?:ed|ing)$/.exec(word);
  if (doubled) out.push(doubled[1]);
  return out;
}

const bare = (word: string) => word.replace(/'(?:s|re|ll|ve|d|m)?$/, "");
export const isFoodToo = (word: string): boolean => FOOD_TOO.has(bare(word)) || stems(bare(word)).some((stem) => FOOD_TOO.has(stem));

export function isPlainWord(word: string): boolean {
  if (CONTRACTED.test(word)) return true;
  const said = bare(word);
  if (said.length <= 2) return SHORT.has(said);
  if (isFoodToo(said)) return false;
  if (EXACT.has(said) || BASE.has(said)) return true;
  return !FOOD_AFTER_ALL.has(said) && stems(said).some((stem) => BASE.has(stem));
}

/** A style of cooking says nothing by itself ("Something Italian"), but on a dish it stands for foods ("Greek salad", "Thai bowl"). */
export const CUISINES: ReadonlySet<string> = new Set(words(`
  american asian chinese french greek indian italian japanese korean mediterranean mexican spanish thai turkish vietnamese
`));
export const DISH_SHAPES: ReadonlySet<string> = new Set(words("bowl bowls plate plates platter dish dishes tray skillet stack stacks cup cups pot"));
