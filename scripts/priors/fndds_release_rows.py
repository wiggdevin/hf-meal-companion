#!/usr/bin/env python3
"""Emits JSON lines of fdc_fndds revisions from FNDDS CSVs using import-fdc.py's readers."""
import importlib.util, json, sys
from collections import defaultdict
from pathlib import Path
spec = importlib.util.spec_from_file_location("import_fdc", Path(__file__).resolve().parents[2] / "scripts" / "import-fdc.py")
fdc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fdc)
SOURCE = "fdc_fndds"
PCOLS = ["fdc_id", "seq_num", "amount", "measure_unit_id", "portion_description", "modifier", "gram_weight", "row_id"]

def main(csv_dir: Path) -> None:
    dt = fdc.SOURCES[SOURCE].data_type
    foods = {r[1]: r[3] for r in fdc._generic_rows(
        SOURCE, csv_dir / "food.csv", "food", ["fdc_id", "data_type", "description", "food_category_id"]
    ) if r[2] == dt and r[3] is not None}
    amounts = defaultdict(lambda: defaultdict(list))
    for _, fid, nid, amt in fdc._staged_food_nutrient_rows(SOURCE, csv_dir):
        if fid in foods:
            amounts[fid][nid].append(amt)
    units = {r[1]: r[2] for r in fdc._generic_rows(SOURCE, csv_dir / "measure_unit.csv", "measure_unit", ["id", "name"])}
    staged = defaultdict(list)
    for row in fdc._staged_food_portion_rows(SOURCE, csv_dir, PCOLS, {}):
        rec = dict(zip(["source", *PCOLS], row))
        if rec["fdc_id"] in foods:
            staged[rec["fdc_id"]].append(rec)
    for fid in sorted(foods, key=int):
        stored = {n.code: v for pid, n in fdc.NUTRIENT_MAP.items() if (v := fdc.select_amount(amounts[fid], pid)) is not fdc.MISSING}
        rows = sorted(staged[fid], key=lambda r: (r["seq_num"] is None, r["seq_num"] or 0, r["row_id"] is None, r["row_id"] or 0))
        portions = fdc.normalise_portions([{
            "seq_num": "" if r["seq_num"] is None else str(r["seq_num"]), "amount": r["amount"] or "",
            "unit_name": units.get(r["measure_unit_id"]) or "", "portion_description": r["portion_description"] or "",
            "modifier": r["modifier"] or "", "gram_weight": "" if r["gram_weight"] is None else repr(r["gram_weight"]),
        } for r in rows])
        print(json.dumps({
            "fdcId": fid, "description": foods[fid],
            "nutrients": [[c, None if stored[c] is None else repr(stored[c])] for c in sorted(stored)],
            "portions": [[p["seq"], p["description"], repr(p["gram_weight"]), p["is_default"]] for p in portions],
        }))

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: fndds_release_rows.py <csv dir>")
    main(Path(sys.argv[1]))
