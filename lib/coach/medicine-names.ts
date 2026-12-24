// Medicine names shared by the onboarding safety check and the coach's medical deflection.
export const US_MEDICINE_NAMES: readonly string[] = [
  "ozempic", "wegovy", "rybelsus", "mounjaro", "zepbound", "semaglutide", "tirzepatide", "liraglutide", "victoza", "saxenda",
  "dulaglutide", "trulicity", "exenatide", "byetta", "bydureon", "lixisenatide", "retatrutide", "compounded semaglutide",
  "phentermine", "adipex", "qsymia", "contrave", "naltrexone", "bupropion", "orlistat", "xenical", "alli", "plenity",
  "setmelanotide", "imcivree", "januvia", "sitagliptin", "glucophage", "jentadueto", "janumet", "pioglitazone", "actos",
  "steglatro", "ertugliflozin", "canagliflozin", "accutane", "isotretinoin", "xanax", "alprazolam", "lipitor", "crestor",
  "rosuvastatin", "adderall", "ritalin", "vyvanse", "zoloft", "sertraline", "prozac", "fluoxetine", "lexapro", "escitalopram",
  "wellbutrin", "eliquis", "xarelto", "plavix", "clopidogrel", "omeprazole", "prilosec", "nexium", "pantoprazole", "gabapentin",
  "topiramate", "topamax", "lamotrigine", "depakote", "seroquel", "abilify", "levothyroxine", "prednisone", "methotrexate", "humira",
  "aspirin", "baby aspirin", "ibuprofen", "advil", "motrin", "acetaminophen", "paracetamol", "tylenol", "naproxen", "aleve",
  "excedrin", "benadryl", "diphenhydramine", "zyrtec", "cetirizine", "claritin", "loratadine", "allegra", "fexofenadine", "sudafed",
  "pepcid", "famotidine", "tums", "antacid", "antacids", "laxative", "laxatives", "miralax", "imodium", "pepto", "melatonin",
  "lisinopril", "losartan", "amlodipine", "metoprolol", "atorvastatin", "simvastatin", "synthroid", "birth control", "the pill",
  "antidepressant", "antidepressants", "ssri", "ssris", "steroid", "steroids", "hrt", "testosterone", "trt", "estrogen", "progesterone", "inhaler",
];
/** Read by the medical deflection only. */
export const INSULIN_NAMES: readonly string[] = [
  "humalog", "novolog", "novorapid", "humulin", "novolin", "admelog", "apidra", "fiasp", "lyumjev", "afrezza",
  "lantus", "basaglar", "toujeo", "tresiba", "levemir", "semglee",
];
/** Read by the medical deflection only. */
export const DIABETES_MEDICINE_NAMES: readonly string[] = [
  "metformin", "glipizide", "glyburide", "glimepiride", "gliclazide", "glucotrol", "amaryl", "jardiance", "empagliflozin", "farxiga", "dapagliflozin", "invokana",
  ...INSULIN_NAMES,
];
