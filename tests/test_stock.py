import json
import tempfile
import unittest
from pathlib import Path

from pypdf import PdfReader
from pypdf.generic import ContentStream

from backend.files import export_parts, read_bom, write_tracker


class StockTests(unittest.TestCase):
    def test_export_targets_include_spares_and_subtract_only_cuts_from_that_material(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        first = next(p for p in project["parts"] if p["profile"])
        first.update(material="Balsa", reviewed=True, included=True, quantity=4, spare=2, cut=4)
        second = {**first, "id": "ply", "material": "Plywood", "quantity": 2, "spare": 1, "cut": 0}
        project["parts"] = [first, second]
        with tempfile.TemporaryDirectory() as d:
            for remaining, expected in ((False, [6, 3]), (True, [2, 3])):
                result = export_parts(project, d, only_remaining=remaining)
                rows = json.loads((Path(result["directory"]) / "manifest.json").read_text())["parts"]
                self.assertEqual([p["quantity"] for p in rows], expected)
                self.assertEqual([p["required"] for p in rows], [4, 2])
                self.assertEqual([p["spare"] for p in rows], [2, 1])
                self.assertNotEqual(Path(rows[0]["pdf"]).parent, Path(rows[1]["pdf"]).parent)
            self.assertEqual([p["cut"] for p in project["parts"]], [4, 0])

    def test_mixed_stock_exports_separately_without_scaling_profiles(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        first = next(p for p in project["parts"] if p["profile"])
        second = {**first, "id": "other-stock", "name": "Other stock", "stockThickness": 6.35}
        first.update(material="Plywood", stockThickness=3.175, reviewed=True, included=True)
        second.update(material="Plywood", reviewed=True, included=True)
        project["parts"] = [first, second]
        with tempfile.TemporaryDirectory() as d:
            result = export_parts(project, d)
            root = Path(result["directory"])
            manifest = json.loads((root / "manifest.json").read_text())
            rows = manifest["parts"]
            self.assertEqual(manifest["units"], "in")
            self.assertEqual([r["thicknessIn"] for r in rows], [0.125, 0.25])
            self.assertEqual(Path(rows[0]["pdf"]).parent.name, "Plywood-0.125in")
            header = (root / "cut-list.csv").read_text().splitlines()[0]
            self.assertIn("thicknessIn", header)
            self.assertNotIn("Mm", header)
            self.assertEqual([r["thicknessMm"] for r in rows], [3.175, 6.35])
            self.assertEqual([r["cadThicknessMm"] for r in rows], [first["thickness"]] * 2)
            self.assertNotEqual(Path(rows[0]["pdf"]).parent, Path(rows[1]["pdf"]).parent)
            operations = []
            for row in rows:
                doc = PdfReader(root / row["pdf"])
                self.assertEqual(doc.metadata.subject, f"Stock thickness {row['thicknessIn']} in")
                operations.append(ContentStream(doc.pages[0].get_contents(), doc).operations)
            self.assertEqual(operations[0], operations[1])
            path = Path(d) / "tracker.csv"
            write_tracker(project, path)
            self.assertEqual(
                [r["stockThickness"] for r in read_bom(path, tracker=True)["rows"]], [3.175, 6.35]
            )

    def test_invalid_stock_cannot_export_or_apply_tracker_counts(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        first = next(p for p in project["parts"] if p["profile"])
        first.update(material="Balsa", reviewed=True, included=True, stockThickness=-1)
        project["parts"] = [first]
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(ValueError, "sheet thickness"):
                export_parts(project, d)
            path = Path(d) / "tracker.csv"
            path.write_text("Part,Thickness (mm),Cut\nA,-1,2\nB,3.175,1\nC,nan,3\n")
            result = read_bom(path, tracker=True)
            self.assertEqual([r["name"] for r in result["rows"]], ["B"])
            self.assertEqual(len(result["warnings"]), 2)
