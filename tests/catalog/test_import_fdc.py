"""Unit tests for the pure parts of scripts/import-fdc.py."""

import contextlib, hashlib, importlib.util, inspect, io, pathlib, tempfile, unittest
from unittest import mock

spec = importlib.util.spec_from_file_location(
    "import_fdc", pathlib.Path(__file__).resolve().parents[2] / "scripts" / "import-fdc.py"
)
fdc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fdc)

CONTRACT_CODES = {
    "energy_kcal", "energy_kcal_calc", "protein", "carbohydrate", "fat_total", "fiber_total",
    "sugars_total", "sodium", "potassium", "calcium", "iron", "magnesium", "zinc",
    "vitamin_c", "vitamin_d", "vitamin_b12", "folate_dfe", "vitamin_a_rae",
    "saturated_fat", "cholesterol",
}
def stage_nutrients(source_key, nutrient_rows, food_rows):
    with tempfile.TemporaryDirectory() as tmp:
        d = pathlib.Path(tmp)
        (d / "nutrient.csv").write_text("id,name,unit_name,nutrient_nbr,rank\n" + nutrient_rows)
        (d / "food_nutrient.csv").write_text("id,fdc_id,nutrient_id,amount\n" + food_rows)
        return list(fdc._staged_food_nutrient_rows(source_key, d))
def portion(seq, amount, unit, weight, desc="", mod=""):
    return {"seq_num": seq, "amount": amount, "unit_name": unit, "portion_description": desc, "modifier": mod, "gram_weight": weight}

class SourceAndDownload(unittest.TestCase):
    def test_registry_and_checksum(self):
        self.assertEqual(sorted(fdc.SOURCES), ["fdc_fndds", "fdc_foundation", "fdc_sr_legacy"])
        self.assertEqual({k: (v.quality_class, v.data_type) for k, v in fdc.SOURCES.items()}, {
            "fdc_foundation": ("analytical", "foundation_food"), "fdc_sr_legacy": ("analytical", "sr_legacy_food"),
            "fdc_fndds": ("survey", "survey_fndds_food"),
        })
        with tempfile.NamedTemporaryFile(delete=False) as fh:
            fh.write(b"chicken thigh, roasted"); path = pathlib.Path(fh.name)
        try: self.assertEqual(fdc.sha256_file(path), hashlib.sha256(b"chicken thigh, roasted").hexdigest())
        finally: path.unlink()

    def test_interrupted_download_never_leaves_partial_zip(self):
        import requests
        class FlakyResp:
            chunks = [b"PK\x03\x04", None]
            raw = property(lambda self: self)
            def read(self, size=-1):
                c = self.chunks.pop(0)
                if c is None: raise requests.exceptions.ConnectionError("connection reset mid-stream")
                return c
            def raise_for_status(self): pass
            def __enter__(self): return self
            def __exit__(self, *exc): return False
        src = fdc.SOURCES["fdc_foundation"]
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            with mock.patch.object(requests, "get", return_value=FlakyResp()), \
                 self.assertRaises(requests.exceptions.ConnectionError):
                fdc.download(src, "test-v1", root=root)
            for p in (f"{src.key}.zip", "checksums.json"): self.assertFalse((root / "test-v1" / p).exists())

class NutrientMapAndAliases(unittest.TestCase):
    def test_contract_map_presence_check_and_aliases(self):
        codes = [n.code for n in fdc.NUTRIENT_MAP.values()] + [fdc.CALC_NUTRIENT.code]
        self.assertEqual((len(codes), set(codes)), (len(set(codes)), CONTRACT_CODES))
        self.assertEqual({k: v.code for k, v in fdc.NUTRIENT_MAP.items()}, {
            1008: "energy_kcal", 1003: "protein", 1005: "carbohydrate", 1004: "fat_total", 1079: "fiber_total",
            2000: "sugars_total", 1093: "sodium", 1092: "potassium", 1087: "calcium", 1089: "iron",
            1090: "magnesium", 1095: "zinc", 1162: "vitamin_c", 1114: "vitamin_d", 1178: "vitamin_b12",
            1190: "folate_dfe", 1106: "vitamin_a_rae", 1258: "saturated_fat", 1253: "cholesterol",
        })
        self.assertEqual({n.unit for n in fdc.NUTRIENT_MAP.values()} | {fdc.CALC_NUTRIENT.unit}, {"kcal", "g", "mg", "µg"})
        self.assertEqual(fdc.CALC_NUTRIENT.derivation, "calculated")
        rows = {r[0]: r for r in fdc.catalog_nutrient_rows()}
        self.assertEqual((rows["protein"][1], rows["energy_kcal_calc"][1]), (1003, None))
        self.assertEqual((rows["energy_kcal"][1], rows["sugars_total"][1]), (1008, 2000))
        with tempfile.TemporaryDirectory() as tmp:
            p = pathlib.Path(tmp) / "nutrient.csv"
            p.write_text("id,name,unit_name,nutrient_nbr,rank\n1008,Energy,KCAL,208,300\n")
            with self.assertRaises(SystemExit) as caught: fdc.assert_nutrient_ids(pathlib.Path(tmp))
            self.assertIn("1003", str(caught.exception))
            p.write_text("id,name,unit_name,nutrient_nbr,rank\n" + "".join(f"{i},x,G,0,0\n" for i in fdc.NUTRIENT_MAP))
            fdc.assert_nutrient_ids(pathlib.Path(tmp))
        self.assertEqual((fdc.nutrient_ids(1008), fdc.nutrient_ids(2000), fdc.nutrient_ids(1003)),
                         ((1008, 2047, 2048), (2000, 1063), (1003,)))
        self.assertEqual([fdc.primary_nutrient_id(i) for i in (2047, 2048, 1063, 1105)], [1008, 1008, 2000, None])
        for alias in (2047, 2048, 1063): self.assertNotIn(alias, fdc.NUTRIENT_MAP)
        self.assertEqual(stage_nutrients(
            "fdc_foundation",
            '2047,Energy (General),KCAL,957,280\n2048,Energy (Specific),KCAL,958,290\n1063,"Sugars, Total",G,269.3,1500\n',
            "1,2512381,2047,437.7\n2,2512381,2048,431.0\n3,2512381,1063,8.4\n",
        ), [["fdc_foundation", "2512381", 2047, 437.7], ["fdc_foundation", "2512381", 2048, 431.0],
            ["fdc_foundation", "2512381", 1063, 8.4]])

    def test_select_amount_and_write_nutrients(self):
        for by_id, primary, exp in [
            ({2047: [437.7], 2048: [431.0]}, 1008, 437.7), ({2048: [431.0]}, 1008, 431.0),
            ({1008: [300.0], 2047: [310.0]}, 1008, 300.0), ({1008: [None], 2047: [5.0]}, 1008, 5.0),
            ({2000: [3.0], 1063: [10.0]}, 2000, 3.0), ({1063: [10.0]}, 2000, 10.0),
            ({1003: [1.0, 2.5]}, 1003, 2.5), ({1008: [None]}, 1008, None),
        ]: self.assertEqual(fdc.select_amount(by_id, primary), exp)
        self.assertIs(fdc.select_amount({}, 1008), fdc.MISSING)
        self.assertIs(fdc.select_amount({1003: [1.0]}, 1008), fdc.MISSING)
        calls = []
        class Cursor:
            def executemany(self, sql, params): calls.append((sql, list(params)))
            def execute(self, sql, params=None): pass
        fdc._write_nutrients(Cursor(), fdc.SOURCES["fdc_foundation"], 7)
        sql, params = calls[0]
        for frag in ("distinct on (r.id)", "array_position", "(s.amount is null)"): self.assertIn(frag, sql)
        by_code = {p[0]: p for p in params}
        self.assertEqual(
            (by_code["energy_kcal"][4], by_code["energy_kcal"][5], by_code["sugars_total"][4], by_code["protein"][4], len(params)),
            ([1008, 2047, 2048], [1008, 2047, 2048], [2000, 1063], [1003], len(fdc.NUTRIENT_MAP)),
        )

class StagingSqlAndPortions(unittest.TestCase):
    def test_ddl_staging_and_sql_contracts(self):
        for t in ("food", "food_nutrient", "food_portion", "measure_unit", "food_category"):
            self.assertIn(f"catalog_staging.{t}", fdc.STAGING_DDL)
        self.assertEqual(fdc.STAGING_DDL.count("create table if not exists"), 5)
        for _, t, _, _, _ in fdc.STAGING_LOADS:
            self.assertIn(f"drop table if exists catalog_staging.{t} cascade", fdc.STAGING_DDL)
        self.assertEqual([fdc._numeric_or_none(v) for v in ("", None, "n/a", " 28.35 ")], [None, None, None, 28.35])
        self.assertEqual(stage_nutrients("fdc_fndds", "1003,Protein,G,203,600\n", "1,2705384,203,12.5\n"),
                         [["fdc_fndds", "2705384", 1003, 12.5]])
        self.assertEqual(stage_nutrients("fdc_fndds", "1003,Protein,G,203,600\n", "1,2705384,999,12.5\n"), [])
        self.assertEqual(stage_nutrients("fdc_fndds", "1105,Retinol,UG,319,7430\n", "1,2705384,319,45.0\n"), [])
        self.assertEqual(stage_nutrients(
            "fdc_fndds", '1005,"Carbohydrate, by diff",G,205,1110\n1050,"Carbohydrate, by sum",G,205.2,1120\n',
            "1,2705384,205,20.1\n2,2705384,205.2,19.8\n"), [["fdc_fndds", "2705384", 1005, 20.1]])
        cols = next(c for _, t, c, _, _ in fdc.STAGING_LOADS if t == "food_portion")
        with tempfile.TemporaryDirectory() as tmp:
            d = pathlib.Path(tmp)
            (d / "food_portion.csv").write_text(
                "id,fdc_id,seq_num,amount,measure_unit_id,portion_description,modifier,gram_weight\n"
                "1,1105295,1,1.0,1119,,Peel,56.7\n2,,1,1.0,,,,30.0\n")
            counts = {}
            rows = list(fdc._staged_food_portion_rows("fdc_foundation", d, cols, counts))
        self.assertEqual((len(rows), rows[0][:2], counts["portions_skipped_no_fdc_id"]), (1, ["fdc_foundation", "1105295"], 1))
        for st in ("raw", "cooked", "boiled", "roasted", "fried", "grilled"): self.assertIn(f"'{st}'", fdc.PREP_STATE_CASE)
        self.assertNotIn("'canned'", fdc.PREP_STATE_CASE)
        self.assertNotIn("'dried'", fdc.PREP_STATE_CASE)
        self.assertTrue(fdc.PREP_STATE_CASE.rstrip().endswith("else null end"))
        self.assertIn(r"\y", fdc.PREP_STATE_CASE)
        self.assertNotIn(r"\b", fdc.PREP_STATE_CASE)
        self.assertIn("s.data_type", inspect.getsource(fdc._write_version_and_foods))
        rev_src = inspect.getsource(fdc._write_revisions)
        for frag in ("s.data_type", "search_doc", "catalog_search_doc(s.description, null, c.description)"):
            self.assertIn(frag, rev_src)

    def test_portions(self):
        self.assertEqual(fdc.portion_label("1.000", "cup", "", "chopped"), "1 cup chopped")
        self.assertEqual(fdc.portion_label("1", "undetermined", "1 thigh", ""), "1 1 thigh")
        self.assertEqual(fdc.portion_label(" 2 ", " oz ", "  ", " raw "), "2 oz raw")
        self.assertEqual((fdc.normalise_portions([]), fdc.normalise_portions([portion("1", "1", "cup", "0.004")])), ([], []))
        kept = fdc.normalise_portions([portion("1", "1", "cup", "158"), portion("2", "1", "cup", "0"), portion("3", "", "", "40")])
        self.assertEqual([(r["description"], r["gram_weight"]) for r in kept], [("1 cup", 158.0)])
        ordered = fdc.normalise_portions([portion("2", "1", "oz", "28.35"), portion("1", "1", "cup", "158")])
        self.assertEqual(([r["seq"] for r in ordered], [r["is_default"] for r in ordered], ordered[0]["description"]),
                         ([1, 2], [True, False], "1 cup"))
        for first_seq in ("0", ""):
            rows = [portion("1", "1", "oz", "28.35"), portion(first_seq, "1", "cup", "158")]
            exp = ["1 cup", "1 oz"] if first_seq == "0" else ["1 oz", "1 cup"]
            self.assertEqual([r["description"] for r in fdc.normalise_portions(rows)], exp)
        light, heavy = portion("1", "1", "cup", "158"), portion("1", "1", "cup", "200")
        fwd, rev = fdc.normalise_portions([light, heavy]), fdc.normalise_portions([heavy, light])
        self.assertEqual((fwd, [r["gram_weight"] for r in fwd]), (rev, [158.0, 200.0]))
        skip_g = fdc.normalise_portions([portion("1", "100", "g", "100"), portion("2", "1", "cup", "158")])
        self.assertEqual(([r["description"] for r in skip_g], [r["is_default"] for r in skip_g]),
                         (["100 g", "1 cup"], [False, True]))
        all_g = fdc.normalise_portions([portion("1", "100", "g", "100"), portion("2", "1", "gm", "1")])
        self.assertEqual([r["is_default"] for r in all_g], [False, False])

class GatesCliAndErrors(unittest.TestCase):
    def test_gates_cli_and_redacted_connect_failure(self):
        self.assertEqual(sorted(fdc.MIN_ROWS), ["fdc_fndds", "fdc_foundation", "fdc_sr_legacy"])
        self.assertTrue(all(v > 0 for v in fdc.MIN_ROWS.values()))
        self.assertEqual(fdc.MAX_MISMATCH_RATE, 0.10)
        self.assertGreaterEqual(fdc.MIN_MACRO_COVERAGE, 0.90)
        src = fdc.SOURCES["fdc_sr_legacy"]
        with self.assertRaises(SystemExit):
            fdc.assert_gates(src, {"revisions": 10, "macro_coverage": 1.0, "energy_mismatch_rate": 0.0})
        healthy = {"revisions": 7500, "macro_coverage": 0.97, "energy_mismatch_rate": 0.02}
        fdc.assert_gates(src, healthy); self.assertEqual(healthy["warnings"], [])
        for report, terms in [
            ({"revisions": 7500, "macro_coverage": 0.80, "energy_mismatch_rate": 0.02},
             ("fdc_sr_legacy", "macro coverage", "0.8", str(fdc.MIN_MACRO_COVERAGE))),
            ({"revisions": 7500, "macro_coverage": 0.97, "energy_mismatch_rate": 0.20},
             ("fdc_sr_legacy", "mismatch", "0.2", str(fdc.MAX_MISMATCH_RATE))),
        ]:
            fdc.assert_gates(src, report); self.assertEqual(len(report["warnings"]), 1)
            for t in terms: self.assertIn(t, report["warnings"][0])
        with self.assertRaises(SystemExit): fdc.parse_args(["--db-url", "postgres://x"])
        rb = fdc.parse_args(["--db-url", "postgres://x", "--rollback-to", "2026-06-01"])
        self.assertEqual((rb.rollback_to, rb.version_label), ("2026-06-01", None))
        self.assertFalse(fdc.parse_args(["--db-url", "postgres://x", "--version-label", "2026-09-12"]).dry_run)

        import psycopg
        secret = "postgres://user:secret@127.0.0.1:1/x"
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(fdc, "download", return_value=pathlib.Path("/dev/null")), \
             mock.patch.object(fdc, "extract", return_value=pathlib.Path("/dev/null")), \
             mock.patch.object(fdc, "assert_nutrient_ids", return_value=None), \
             mock.patch.object(psycopg, "connect", side_effect=psycopg.OperationalError(f"bad host {secret}")), \
             contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), \
             self.assertRaises(SystemExit) as ctx:
            fdc.main(["--db-url", secret, "--version-label", "t"])
        for leaked in ("secret", secret):
            for text in (str(ctx.exception), out.getvalue(), err.getvalue()): self.assertNotIn(leaked, text)

if __name__ == "__main__":
    unittest.main()
