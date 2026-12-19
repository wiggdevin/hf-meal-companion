"""Create authored label panels and local synthetic speech; never reads account media."""
import hashlib, json, shutil, subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent / "public-capture"
ROOT.mkdir(exist_ok=True)
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
def font(sz):
    try: return ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", sz)
    except OSError: return ImageFont.load_default(size=sz)

LABELS = [
    ("label-40g", "Synthetic Oat Squares", 40, {"Calories": 120, "Total Fat": "4 g", "Total Carbohydrate": "16 g", "Protein": "5 g"},
     {"energy_kcal": 300, "fat_total": 10, "carbohydrate": 40, "protein": 12.5}, "oats, water"),
    ("label-50g", "Synthetic Rice Apple Mix", 50, {"Calories": 100, "Total Fat": "0 g", "Total Carbohydrate": "20 g", "Protein": "5 g"},
     {"energy_kcal": 200, "fat_total": 0, "carbohydrate": 40, "protein": 10}, "rice, apple"),
]
media = []
for ident, name, grams, printed, expected, ing in LABELS:
    img = Image.new("RGB", (850, 1100), "white")
    d = ImageDraw.Draw(img)
    d.rectangle((35, 35, 815, 1065), outline="black", width=4)
    for xy, txt, sz in [((60, 55), f"{name} (TEST)", 27), ((60, 115), "Nutrition Facts", 70), ((60, 215), f"Serving size {grams} g", 38),
                        ((60, 880), "Ingredients:", 30), ((60, 930), ing, 30)]:
        d.text(xy, txt, font=font(sz), fill="black")
    d.line((60, 285, 790, 285), fill="black", width=15)
    for n, (k, v) in enumerate(printed.items()):
        y = 325 + n * 105
        d.text((60, y), f"{k}  {v}", font=font(40), fill="black")
        d.line((60, y + 75, 790, y + 75), fill="black", width=2)
    img.save(ROOT / f"{ident}.png")
    media.append({"id": ident, "name": name, "servingGrams": grams, "printed": printed,
                  "per100g": expected, "ingredientsText": ing, "omittedNutrients": "unknown, never zero"})
(ROOT / "label-gold.json").write_text(json.dumps(media, indent=2) + "\n")
mp = ROOT / "manifest.json"
if mp.exists():
    m = json.loads(mp.read_text())
    for a in m["authoredAssets"]: a["sha256"] = sha(ROOT / Path(a["path"]).name)
    m["corpusSha256"], m["labelGoldSha256"] = sha(ROOT / "cases.jsonl"), sha(ROOT / "label-gold.json")
    mp.write_text(json.dumps(m, indent=2) + "\n")
vr = ROOT / "generated"
vr.mkdir(exist_ok=True)
if shutil.which("say"):
    for ident, txt in [("voice-grams", "I ate 150 grams of cooked chicken breast."), ("voice-salmon", "I ate 100 grams of salmon.")]:
        subprocess.run(["say", "--file-format=WAVE", "--data-format=LEI16@16000", "-o", str(vr / f"{ident}.wav"), txt], check=True)
    print("Generated two synthetic labels and two local speech fixtures.")
else: print("Generated labels. Speech not generated: macOS say is unavailable.")
