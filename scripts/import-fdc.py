#!/usr/bin/env python3
"""Import USDA FoodData Central bulk CSVs into catalog_* (download -> stage -> build -> activate).

Usage: python3 scripts/import-fdc.py --version-label 2026-09-12 [--dry-run] [--db-url URL]
       python3 scripts/import-fdc.py --rollback-to 2026-06-01
"""
import argparse, csv, hashlib, json, os, re, shutil, sys, zipfile
from collections import defaultdict, namedtuple
from decimal import Decimal, InvalidOperation
from pathlib import Path

DOWNLOAD_ROOT, USER_AGENT = Path(os.path.expanduser("~/Backups/usda/fdc")), "hf-meal-companion/1.0 (catalog import)"
Source = namedtuple("Source", "key url quality_class data_type")
Nutrient = namedtuple("Nutrient", "code name unit group derivation")
_FDC = "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central"
SOURCES = {
    "fdc_foundation": Source("fdc_foundation", f"{_FDC}_foundation_food_csv_2026-04-30.zip", "analytical", "foundation_food"),
    "fdc_sr_legacy": Source("fdc_sr_legacy", f"{_FDC}_sr_legacy_food_csv_2018-04.zip", "analytical", "sr_legacy_food"),
    "fdc_fndds": Source("fdc_fndds", f"{_FDC}_survey_food_csv_2024-10-31.zip", "survey", "survey_fndds_food"),
}
NUTRIENT_MAP = {fid: Nutrient(c, name, u, grp, "measured") for fid, c, name, u, grp in [
    (1008, "energy_kcal", "Energy", "kcal", "energy"), (1003, "protein", "Protein", "g", "macro"),
    (1005, "carbohydrate", "Carbohydrate, by difference", "g", "macro"), (1004, "fat_total", "Total lipid (fat)", "g", "macro"),
    (1079, "fiber_total", "Fiber, total dietary", "g", "macro"), (2000, "sugars_total", "Sugars, total including NLEA", "g", "macro"),
    (1093, "sodium", "Sodium, Na", "mg", "mineral"), (1092, "potassium", "Potassium, K", "mg", "mineral"),
    (1087, "calcium", "Calcium, Ca", "mg", "mineral"), (1089, "iron", "Iron, Fe", "mg", "mineral"),
    (1090, "magnesium", "Magnesium, Mg", "mg", "mineral"), (1095, "zinc", "Zinc, Zn", "mg", "mineral"),
    (1162, "vitamin_c", "Vitamin C, total ascorbic acid", "mg", "vitamin"), (1114, "vitamin_d", "Vitamin D (D2 + D3)", "µg", "vitamin"),
    (1178, "vitamin_b12", "Vitamin B-12", "µg", "vitamin"), (1190, "folate_dfe", "Folate, DFE", "µg", "vitamin"),
    (1106, "vitamin_a_rae", "Vitamin A, RAE", "µg", "vitamin"), (1258, "saturated_fat", "Fatty acids, total saturated", "g", "lipid"),
    (1253, "cholesterol", "Cholesterol", "mg", "lipid"),
]}
NUTRIENT_PRIORITY = {1008: (1008, 2047, 2048), 2000: (2000, 1063)}
NUTRIENT_ALIASES = {a: p for p, ids in NUTRIENT_PRIORITY.items() for a in ids if a != p}
MISSING = object()
CALC_NUTRIENT = Nutrient("energy_kcal_calc", "Energy, Atwater calculated", "kcal", "energy", "calculated")

def nutrient_ids(primary_id: int) -> tuple: return NUTRIENT_PRIORITY.get(primary_id, (primary_id,))
def primary_nutrient_id(fdc_id: int): return fdc_id if fdc_id in NUTRIENT_MAP else NUTRIENT_ALIASES.get(fdc_id)
def select_amount(amounts_by_id: dict, primary_id: int):
    staged = False
    for fdc_id in nutrient_ids(primary_id):
        if fdc_id not in amounts_by_id: continue
        staged = True
        if present := [a for a in amounts_by_id[fdc_id] if a is not None]: return max(present)
    return None if staged else MISSING
def _csv_rows(path: Path):
    with open(path, newline="", encoding="utf-8-sig") as fh: yield from csv.DictReader(fh)
def catalog_nutrient_rows():
    return [(n.code, fid, n.name, n.unit, n.group, n.derivation) for fid, n in NUTRIENT_MAP.items()] + [
        (CALC_NUTRIENT.code, None, CALC_NUTRIENT.name, CALC_NUTRIENT.unit, CALC_NUTRIENT.group, CALC_NUTRIENT.derivation)]

def assert_nutrient_ids(csv_dir: Path) -> None:
    if not (path := csv_dir / "nutrient.csv").exists(): raise SystemExit(f"{path} is missing; the zip layout changed")
    present = {int(r["id"]) for r in _csv_rows(path) if r["id"].strip().isdigit()}
    if missing := sorted(set(NUTRIENT_MAP) - present):
        raise SystemExit(f"nutrient.csv in {csv_dir} does not carry these mapped ids: {missing}. Fix NUTRIENT_MAP.")

def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""): digest.update(chunk)
    return digest.hexdigest()

def download(source: Source, version_label: str, root: Path = DOWNLOAD_ROOT) -> Path:
    import requests  # lazy so pure helpers load without requests
    target_dir = root / version_label
    target_dir.mkdir(parents=True, exist_ok=True)
    zip_path = target_dir / f"{source.key}.zip"
    if not zip_path.exists():
        print(f"downloading {source.key} from {source.url}", file=sys.stderr)
        part_path = zip_path.with_suffix(".part")
        with requests.get(source.url, stream=True, timeout=300, headers={"User-Agent": USER_AGENT}) as resp:
            resp.raise_for_status()
            with open(part_path, "wb") as fh: shutil.copyfileobj(resp.raw, fh)
        os.replace(part_path, zip_path)
    digest, record = sha256_file(zip_path), target_dir / "checksums.json"
    known = json.loads(record.read_text()) if record.exists() else {}
    if known.get(source.key) not in (None, digest):
        raise SystemExit(f"{source.key}: sha256 changed under label {version_label}; use a new label")
    known[source.key] = digest
    record.write_text(json.dumps(known, indent=2, sort_keys=True) + "\n")
    print(f"{source.key} sha256 {digest}", file=sys.stderr)
    return zip_path

def extract(zip_path: Path, dest: Path) -> Path:
    dest.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path) as zf:
        for member in zf.namelist():
            if (name := Path(member).name).endswith(".csv"):
                with zf.open(member) as src, open(dest / name, "wb") as out: shutil.copyfileobj(src, out)
    return dest

def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Import FDC bulk CSVs into catalog_*")
    for flags, kw in [
        (("--db-url",), {"default": os.environ.get("CATALOG_IMPORT_DB_URL")}), (("--version-label",), {}),
        (("--sources",), {"default": ",".join(SOURCES)}), (("--url",), {"action": "append", "default": [], "metavar": "KEY=URL"}),
        (("--download-root",), {"default": str(DOWNLOAD_ROOT)}), (("--dry-run",), {"action": "store_true"}),
        (("--rollback-to",), {"metavar": "LABEL"}),
    ]: p.add_argument(*flags, **kw)
    args = p.parse_args(argv)
    if not args.db_url: p.error("set --db-url or CATALOG_IMPORT_DB_URL")
    if not args.rollback_to and not args.version_label: p.error("--version-label is required unless --rollback-to is given")
    return args

_PORTION_COLS = ["fdc_id", "seq_num", "amount", "measure_unit_id", "portion_description", "modifier", "gram_weight"]
_STAGING_TABLES = [
    ("food", "fdc_id text not null, data_type text, description text, food_category_id text, primary key (source, fdc_id)",
     ["fdc_id", "data_type", "description", "food_category_id"], ["fdc_id", "data_type", "description", "food_category_id"], True),
    ("food_nutrient", "fdc_id text not null, nutrient_id integer not null, amount numeric",
     ["fdc_id", "nutrient_id", "amount"], ["fdc_id", "nutrient_id", "amount"], True),
    ("food_portion", "fdc_id text not null, seq_num integer, amount text, measure_unit_id text, "
     "portion_description text, modifier text, gram_weight numeric, row_id integer", _PORTION_COLS + ["row_id"], _PORTION_COLS, False),
    ("measure_unit", "id text not null, name text, primary key (source, id)", ["id", "name"], ["id", "name"], False),
    ("food_category", "id text not null, description text, primary key (source, id)", ["id", "description"], ["id", "description"], False),
]
# Throwaway landing zone: rebuild every staging table each run.
STAGING_DDL = "\n".join(
    ["create schema if not exists catalog_staging;"]
    + [f"drop table if exists catalog_staging.{t} cascade;\ncreate table if not exists catalog_staging.{t} (source text not null, {cols});"
       for t, cols, _, _, _ in _STAGING_TABLES]
    + ["create index if not exists staging_food_nutrient_key on catalog_staging.food_nutrient (source, fdc_id);",
       "create index if not exists staging_food_portion_key on catalog_staging.food_portion (source, fdc_id);"]
)
STAGING_LOADS = [(f"{t}.csv", t, cols, csv_cols, req) for t, _, cols, csv_cols, req in _STAGING_TABLES]
NUMERIC_COLUMNS, INTEGER_COLUMNS = {"gram_weight"}, {"nutrient_id", "seq_num"}

def _parse_or_none(value, parser, err):
    value = (value or "").strip()
    try: return parser(value) if value else None
    except err: return None
def _numeric_or_none(value): return _parse_or_none(value, float, ValueError)
def _nutrient_nbr_key(value): return _parse_or_none(value, lambda v: Decimal(v).normalize(), InvalidOperation)
def _staging_value(table, column, raw):
    if column in INTEGER_COLUMNS: return None if (num := _numeric_or_none(raw)) is None else int(num)
    return _numeric_or_none(raw) if column in NUMERIC_COLUMNS or (column == "amount" and table != "food_portion") else (raw or None)

def _nutrient_nbr_map(csv_dir: Path) -> dict:
    if not (path := csv_dir / "nutrient.csv").exists(): raise SystemExit(f"{path} is missing; the zip layout changed")
    return {nbr: int(rid) for r in _csv_rows(path)
            if (nbr := _nutrient_nbr_key(r.get("nutrient_nbr"))) is not None and (rid := _numeric_or_none(r.get("id"))) is not None}
def _resolve_nutrient_id(raw_nutrient_id, nbr_map: dict):
    if (key := _nutrient_nbr_key(raw_nutrient_id)) is None: return None
    if key == key.to_integral_value() and primary_nutrient_id(int(key)) is not None: return int(key)
    return cand if (cand := nbr_map.get(key)) is not None and primary_nutrient_id(cand) is not None else None

def _cell(row, col): return (row.get(col) or "").strip()
def _staged_food_nutrient_rows(source_key: str, csv_dir: Path):
    nbr_map = _nutrient_nbr_map(csv_dir)
    for row in _csv_rows(csv_dir / "food_nutrient.csv"):
        if (resolved := _resolve_nutrient_id(row.get("nutrient_id"), nbr_map)) is not None:
            yield [source_key, _cell(row, "fdc_id") or None, resolved, _staging_value("food_nutrient", "amount", _cell(row, "amount"))]

def _staged_food_portion_rows(source_key: str, csv_dir: Path, columns: list, counts: dict):
    skipped = 0
    for row in _csv_rows(csv_dir / "food_portion.csv"):
        if not _cell(row, "fdc_id"):
            skipped += 1
            continue
        rid = _numeric_or_none(row.get("id"))
        yield [source_key, *(_staging_value("food_portion", c, _cell(row, c)) for c in columns if c != "row_id"),
               int(rid) if rid is not None else None]
    counts["portions_skipped_no_fdc_id"] = skipped

def _generic_rows(source_key: str, path: Path, table: str, columns: list):
    for row in _csv_rows(path): yield [source_key, *(_staging_value(table, c, _cell(row, c)) for c in columns)]

def _copy_rows(cur, table: str, columns: list, rows) -> int:
    written = 0
    with cur.copy(f"copy catalog_staging.{table} ({', '.join(['source', *columns])}) from stdin") as cp:
        for values in rows:
            cp.write_row(values)
            written += 1
    return written

def stage_source(conn, source_key: str, csv_dir: Path) -> dict:
    counts = {}
    with conn.cursor() as cur:
        cur.execute(STAGING_DDL)
        for filename, table, columns, csv_columns, required in STAGING_LOADS:
            if not (path := csv_dir / filename).exists():
                if required: raise SystemExit(f"{path} is missing; the zip layout changed")
                print(f"  {filename}: absent, skipped", file=sys.stderr)
                counts[table] = 0
                continue
            rows = (_staged_food_nutrient_rows(source_key, csv_dir) if table == "food_nutrient"
                    else _staged_food_portion_rows(source_key, csv_dir, columns, counts) if table == "food_portion"
                    else _generic_rows(source_key, path, table, csv_columns))
            counts[table] = _copy_rows(cur, table, columns, rows)
            print(f"  {filename}: {counts[table]} rows", file=sys.stderr)
    return counts

# Postgres ARE word boundaries use \y (not \b, which is backspace).
PREP_STATE_CASE = r"""case
  when lower(s.description) ~ '\yraw\y'                                    then 'raw'
  when lower(s.description) ~ '\y(roasted|baked)\y'                        then 'roasted'
  when lower(s.description) ~ '\ygrilled\y'                                then 'grilled'
  when lower(s.description) ~ '\y(fried|pan-fried|deep fried)\y'           then 'fried'
  when lower(s.description) ~ '\y(boiled|simmered|poached)\y'              then 'boiled'
  when lower(s.description) ~ '\y(cooked|braised|steamed|broiled|stewed)\y' then 'cooked'
  else null end"""

NUTRIENT_INSERT_SQL = """insert into catalog_food_nutrients (food_revision_id, nutrient_code, amount_per_100g)
select distinct on (r.id) r.id, %s, s.amount from catalog_staging.food_nutrient s
  join catalog_foods f on f.source = %s and f.source_id = s.fdc_id
  join catalog_food_revisions r on r.catalog_food_id = f.id and r.catalog_version_id = %s
 where s.source = %s and s.nutrient_id = any(%s::integer[])
 order by r.id, (s.amount is null), array_position(%s::integer[], s.nutrient_id), s.amount desc
on conflict (food_revision_id, nutrient_code) do update set amount_per_100g = excluded.amount_per_100g"""

def _write_version_and_foods(cur, source: Source, version_label: str) -> int:
    cur.execute("insert into catalog_versions (source, version_label) values (%s, %s) on conflict (source, version_label) do nothing",
                (source.key, version_label))
    cur.execute("select id from catalog_versions where source = %s and version_label = %s", (source.key, version_label))
    version_id = cur.fetchone()[0]
    cur.executemany("insert into catalog_nutrients (code, fdc_nutrient_id, name, unit, nutrient_group, derivation) "
                    "values (%s, %s, %s, %s, %s, %s) on conflict (code) do nothing", catalog_nutrient_rows())
    cur.execute("insert into catalog_foods (source, source_id) select %s, s.fdc_id from catalog_staging.food s "
                "where s.source = %s and s.data_type = %s on conflict (source, source_id) do nothing",
                (source.key, source.key, source.data_type))
    return version_id

def _write_revisions(cur, source: Source, version_id: int) -> None:
    cur.execute(
        f"""insert into catalog_food_revisions (catalog_food_id, catalog_version_id, description, brand, category,
              prep_state, quality_class, quality_flags, content_hash, is_active, search_doc)
            select f.id, %s, s.description, null, c.description, {PREP_STATE_CASE}, %s, '{{}}'::text[],
                   md5(coalesce(s.description, '') || '|' || coalesce(c.description, '')),
                   false, catalog_search_doc(s.description, null, c.description)
              from catalog_staging.food s join catalog_foods f on f.source = %s and f.source_id = s.fdc_id
              left join catalog_staging.food_category c on c.source = s.source and c.id = s.food_category_id
             where s.source = %s and s.data_type = %s and s.description is not null
            on conflict (catalog_food_id, catalog_version_id) do nothing""",
        (version_id, source.quality_class, source.key, source.key, source.data_type))

def _write_nutrients(cur, source: Source, version_id: int) -> None:
    cur.executemany(NUTRIENT_INSERT_SQL, [
        (n.code, source.key, version_id, source.key, ids := list(nutrient_ids(fid)), ids) for fid, n in NUTRIENT_MAP.items()])
    cur.execute(
        "insert into catalog_food_nutrients (food_revision_id, nutrient_code, amount_per_100g) "
        "select r.id, 'energy_kcal_calc', a.kcal from catalog_food_revisions r, lateral catalog_atwater_kcal(r.id) a "
        "where r.catalog_version_id = %s and a.complete "
        "on conflict (food_revision_id, nutrient_code) do update set amount_per_100g = excluded.amount_per_100g", (version_id,))

def _write_quality_flags(cur, version_id: int) -> None:
    cur.execute(
        """with vals as (
             select r.id, max(n.amount_per_100g) filter (where n.nutrient_code = 'energy_kcal') as rep,
                    max(n.amount_per_100g) filter (where n.nutrient_code = 'energy_kcal_calc') as calc,
                    bool_or(n.nutrient_code = 'fiber_total' and n.amount_per_100g is not null) as has_fiber,
                    bool_or(n.nutrient_code = 'carbohydrate' and n.amount_per_100g is not null) as has_carb
               from catalog_food_revisions r left join catalog_food_nutrients n on n.food_revision_id = r.id
              where r.catalog_version_id = %s group by r.id)
           update catalog_food_revisions r set quality_flags = (
               case when v.calc is null then array['atwater_incomplete'] else '{}' end
            || case when v.has_carb and not coalesce(v.has_fiber, false) then array['carb_basis_total'] else '{}' end
            || case when v.calc is not null and v.rep is not null and v.rep > 0
                     and abs(v.rep - v.calc) / v.rep > 0.10 then array['energy_mismatch'] else '{}' end)::text[]
             from vals v where v.id = r.id""", (version_id,))

def build_source(conn, source: Source, version_label: str) -> int:
    with conn.cursor() as cur:
        version_id = _write_version_and_foods(cur, source, version_label)
        _write_revisions(cur, source, version_id)
        _write_nutrients(cur, source, version_id)
        _write_quality_flags(cur, version_id)
    return version_id

UNITLESS, GRAM_UNITS = {"", "undetermined", "na", "none"}, {"g", "gram", "grams", "gm"}

def portion_label(amount: str, unit: str, description: str, modifier: str) -> str:
    amount = (amount or "").strip()
    amount = amount.rstrip("0").rstrip(".") if "." in amount else amount
    unit = "" if (u := (unit or "").strip()).lower() in UNITLESS else u
    return re.sub(r"\s+", " ", " ".join(p for p in [amount, unit, (description or "").strip(), (modifier or "").strip()] if p)).strip()

def normalise_portions(rows):
    kept = []
    for index, row in enumerate(rows):
        grams = round(g, 2) if (g := _numeric_or_none(row.get("gram_weight"))) is not None else None
        if grams is None or grams <= 0: continue
        if not (label := portion_label(row.get("amount", ""), row.get("unit_name", ""),
                                        row.get("portion_description", ""), row.get("modifier", ""))): continue
        seq = _numeric_or_none(row.get("seq_num"))
        unit = (row.get("unit_name") or "").strip().lower()
        kept.append((int(seq) if seq is not None else 10 ** 6, label, grams, index, unit in GRAM_UNITS))
    kept.sort(key=lambda r: r[:4])
    default_seq = next((i for i, r in enumerate(kept, 1) if not r[4]), None)
    return [{"seq": i, "description": r[1], "gram_weight": r[2], "is_default": i == default_seq} for i, r in enumerate(kept, 1)]

def load_portions(conn, source: Source, version_id: int) -> int:
    written = 0
    with conn.cursor() as read_cur, conn.cursor() as write_cur:
        read_cur.execute(
            """select r.id, p.seq_num, p.amount, coalesce(u.name, ''), p.portion_description, p.modifier, p.gram_weight
                 from catalog_staging.food_portion p join catalog_foods f on f.source = %s and f.source_id = p.fdc_id
                 join catalog_food_revisions r on r.catalog_food_id = f.id and r.catalog_version_id = %s
                 left join catalog_staging.measure_unit u on u.source = p.source and u.id = p.measure_unit_id
                where p.source = %s order by r.id, p.seq_num nulls last, p.row_id""", (source.key, version_id, source.key))
        by_rev = defaultdict(list)
        for rev_id, seq_num, amount, unit, desc, modifier, grams in read_cur:
            by_rev[rev_id].append({
                "seq_num": "" if seq_num is None else str(seq_num), "amount": amount or "", "unit_name": unit or "",
                "portion_description": desc or "", "modifier": modifier or "", "gram_weight": "" if grams is None else str(grams)})
        write_cur.execute("delete from catalog_portions where food_revision_id in "
                          "(select id from catalog_food_revisions where catalog_version_id = %s)", (version_id,))
        with write_cur.copy("copy catalog_portions (food_revision_id, description, gram_weight, seq, is_default) from stdin") as cp:
            for rev_id, rows in by_rev.items():
                for r in normalise_portions(rows):
                    cp.write_row([rev_id, r["description"], r["gram_weight"], r["seq"], r["is_default"]])
                    written += 1
    print(f"  portions: {written} rows", file=sys.stderr)
    return written

MIN_ROWS = {"fdc_foundation": 300, "fdc_sr_legacy": 7000, "fdc_fndds": 5000}
MIN_MACRO_COVERAGE, MAX_MISMATCH_RATE = 0.90, 0.10

def validate(conn, version_id: int) -> dict:
    with conn.cursor() as cur:
        cur.execute(
            """select count(*), count(*) filter (where 'energy_mismatch' = any(quality_flags)),
                      count(*) filter (where 'atwater_incomplete' = any(quality_flags)),
                      (select count(*) from (select r.id from catalog_food_revisions r
                         join catalog_food_nutrients n on n.food_revision_id = r.id
                        where r.catalog_version_id = %s and n.amount_per_100g is not null
                          and n.nutrient_code in ('protein','carbohydrate','fat_total') group by r.id having count(*) = 3) x),
                      (select count(*) from catalog_portions where food_revision_id in
                         (select id from catalog_food_revisions where catalog_version_id = %s))
                 from catalog_food_revisions where catalog_version_id = %s""", (version_id, version_id, version_id))
        revisions, mismatched, incomplete, with_macros, portions = cur.fetchone()
    return {"revisions": revisions, "portions": portions, "with_macros": with_macros,
            "macro_coverage": round(with_macros / max(revisions, 1), 4), "atwater_incomplete": incomplete,
            "energy_mismatch": mismatched, "energy_mismatch_rate": round(mismatched / max(revisions - incomplete, 1), 4)}

def assert_gates(source: Source, report: dict) -> None:
    if report["revisions"] < (floor := MIN_ROWS[source.key]):
        raise SystemExit(f"{source.key}: {report['revisions']} revisions, floor is {floor}")
    cov, rate = report["macro_coverage"], report["energy_mismatch_rate"]
    warnings = [msg for cond, msg in [
        (cov < MIN_MACRO_COVERAGE, f"{source.key}: macro coverage {cov} below {MIN_MACRO_COVERAGE}"),
        (rate > MAX_MISMATCH_RATE, f"{source.key}: energy mismatch rate {rate} above {MAX_MISMATCH_RATE}"),
    ] if cond]
    for w in warnings: print(f"warning: {w}", file=sys.stderr)
    report["warnings"] = warnings

def already_active(conn, label: str, source_keys) -> bool:
    keys = list(source_keys)
    with conn.cursor() as cur:
        cur.execute("select count(*) from catalog_versions where version_label = %s and is_active and source = any(%s)", (label, keys))
        return cur.fetchone()[0] == len(keys)

def rollback(conn, label: str) -> None:
    with conn.cursor() as cur:
        cur.execute("select count(*) from catalog_versions where version_label = %s", (label,))
        if cur.fetchone()[0] == 0: raise SystemExit(f"no catalog_versions row carries label {label}")
        cur.execute("select catalog_activate_version(%s)", (label,))
    conn.commit()
    print(f"rolled back to {label}", file=sys.stderr)

def fetch_one(args, key: str, overrides: dict) -> tuple:
    base = SOURCES[key]
    source = Source(base.key, overrides.get(key, base.url), base.quality_class, base.data_type)
    print(f"== {key}", file=sys.stderr)
    csv_dir = extract(download(source, args.version_label, Path(args.download_root)),
                      Path(args.download_root) / args.version_label / key)
    assert_nutrient_ids(csv_dir)
    return source, csv_dir

def import_one(conn, source: Source, csv_dir: Path, version_label: str) -> dict:
    stage_source(conn, source.key, csv_dir)
    version_id = build_source(conn, source, version_label)
    load_portions(conn, source, version_id)
    report = validate(conn, version_id)
    assert_gates(source, report)
    with conn.cursor() as cur:
        cur.execute("update catalog_versions set row_counts = %s where id = %s", (json.dumps(report), version_id))
    print(f"  {json.dumps(report)}", file=sys.stderr)
    return report

def main(argv=None) -> int:
    import psycopg
    args = parse_args(argv)
    overrides = dict(pair.split("=", 1) for pair in args.url)
    keys = [k.strip() for k in args.sources.split(",") if k.strip()]
    for key in keys:
        if key not in SOURCES: raise SystemExit(f"unknown source {key}; choose from {', '.join(SOURCES)}")
    fetched = {} if args.rollback_to else {key: fetch_one(args, key, overrides) for key in keys}
    try: conn = psycopg.connect(args.db_url, autocommit=False)
    except (psycopg.Error, OSError) as exc:
        raise SystemExit(f"database connection failed: {type(exc).__name__} (details withheld; check CATALOG_IMPORT_DB_URL)") from None
    with conn:
        if args.rollback_to:
            rollback(conn, args.rollback_to)
            return 0
        if already_active(conn, args.version_label, keys):
            print(f"{args.version_label} is already active; nothing to do", file=sys.stderr)
            return 0
        reports = {key: import_one(conn, source, csv_dir, args.version_label) for key, (source, csv_dir) in fetched.items()}
        if args.dry_run:
            conn.commit()
            print("dry run: rows loaded, version NOT activated", file=sys.stderr)
        else:
            with conn.cursor() as cur: cur.execute("select catalog_activate_version(%s)", (args.version_label,))
            conn.commit()
            print(f"activated {args.version_label}", file=sys.stderr)
        print(json.dumps(reports, indent=2))
    return 0

if __name__ == "__main__": sys.exit(main())
