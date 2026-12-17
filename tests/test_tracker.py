import csv
import json
import tempfile
import unittest
from pathlib import Path

import openpyxl

from backend.files import TRACKER_HEADERS, read_bom, write_tracker


class TrackerTests(unittest.TestCase):
    def test_branch_scoped_workbook_keeps_exact_source_even_when_tab_name_is_truncated(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        source = dict(
            repository="Team/Plane",
            branch="Prototype-1/HorizontalTail/Revision-B",
            assembly="Wing.SLDASM",
            configuration="Default",
        )
        project["gitSource"] = {**source, "localPath": "private", "commit": "abc"}
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tracker.xlsx"
            write_tracker(project, path)
            wb = openpyxl.load_workbook(path)
            self.assertIn("Prototype-1", wb.active.title)
            self.assertLessEqual(len(wb.active.title), 31)
            self.assertEqual(wb["CutPilot source"].sheet_state, "hidden")
            wb.close()
            result = read_bom(path, tracker=True)
            self.assertEqual(result["source"], source)
            self.assertEqual(result["rows"][0]["cut"], project["parts"][0]["cut"])

    def test_xlsx_export_matches_master_and_round_trips_counts_links_and_dates(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        p = project["parts"][0]
        p.update(
            name="=Literal part name",
            notes="=1+1",
            quantity=4,
            spare=2,
            cut=4,
            cutDate="2026-12-01",
            cadFile="rib.SLDPRT",
            cadUrl="https://example.com/rib.SLDPRT",
            pdfUrl="https://example.com/rib.pdf",
        )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tracker.xlsx"
            temporary = Path(folder) / "tracker.tmp"
            write_tracker(project, temporary, "xlsx")
            temporary.rename(path)
            wb = openpyxl.load_workbook(path)
            ws = wb["Laser-Cutting Part Status Track"]
            self.assertEqual([c.value for c in ws[1]], TRACKER_HEADERS)
            self.assertEqual(ws["A2"].data_type, "s")
            self.assertEqual(ws["J2"].data_type, "s")
            self.assertEqual(ws["H2"].value, "Cut In-Progress")
            self.assertEqual(ws["N2"].value, 2)
            self.assertEqual(ws["C2"].hyperlink.target, p["cadUrl"])
            self.assertEqual(ws["F2"].hyperlink.target, p["pdfUrl"])
            self.assertEqual(ws["I2"].value.date().isoformat(), p["cutDate"])
            self.assertEqual(ws.freeze_panes, "C2")
            self.assertTrue(ws.column_dimensions["P"].hidden)
            self.assertIsNone(ws.auto_filter.ref)
            self.assertEqual(wb.calculation.calcMode, "autoNoTable")
            self.assertTrue(wb.calculation.iterate)
            self.assertEqual(ws["B1"].fill.fgColor.rgb, "FF356854")
            self.assertEqual(ws["A1"].font.name, "Arial")
            self.assertEqual(ws["A1"].font.sz, 12)
            self.assertEqual(ws["J2"].font.sz, 10)
            self.assertTrue(ws["D2"].font.bold)
            self.assertEqual(ws["I2"].number_format, "mm/dd/yyyy")
            self.assertEqual(ws.column_dimensions["J"].width, 40.01)
            lists = {
                str(v.sqref).split("2")[0]: v.formula1
                for v in ws.data_validations.dataValidation
                if v.type == "list"
            }
            self.assertEqual(set(lists), {"B", "E", "G", "H"})
            self.assertEqual(lists["E"], '"Ready,In Progress,Not Ready"')
            self.assertEqual(lists["H"], '"Cut Successfully,Cut In-Progress,Uncut,Cut Failure"')
            self.assertEqual([str(rule.sqref) for rule in ws.conditional_formatting], ["B2:B1030"])
            wb.close()
            result = read_bom(path, tracker=True)
            self.assertFalse(result["warnings"])
            row = result["rows"][0]
            for key in ("name", "notes", "quantity", "spare", "cut", "cutDate", "cadUrl", "pdfUrl"):
                self.assertEqual(row[key], p[key])

    def test_reference_part_colours_subsystem_bands_and_in_progress_readiness(self):
        names = ["Servo Plate", "Root_Rib (Balsa)", "Front Spar · body 2", "Wing_Top_RootRib1"]
        parts = [dict(id=str(i), name=name, included=True, quantity=2, cut=i) for i, name in enumerate(names)]
        parts[0]["assemblyPath"] = "Aircraft/Wing/Servo Mount/Servo Plate"
        parts[-1]["notes"] = "Long comment on a part. " * 10
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "tracker.xlsx"
            write_tracker({"parts": parts}, path)
            wb = openpyxl.load_workbook(path)
            ws = wb.active
            self.assertEqual(
                [ws.cell(r, 1).fill.fgColor.rgb for r in (2, 3, 4)], ["FFFCE5CD", "FFFFF2CC", "FFD9EAD3"]
            )
            self.assertIsNone(ws["A5"].fill.patternType)
            self.assertEqual(
                [ws.cell(r, 2).fill.fgColor.rgb for r in (2, 3, 4)], ["FFFFFFFF", "FFF6F8F9", "FFFFFFFF"]
            )
            self.assertEqual(ws["B2"].border.left.color.rgb, "FF356854")
            self.assertEqual(ws["B2"].value, "Wing / Servo Mount")
            self.assertEqual(ws["C2"].border.left.style, "thin")
            self.assertEqual(ws.row_dimensions[1].height, 22.5)
            self.assertGreater(ws.row_dimensions[5].height, 22.5)
            ws["E2"] = "In Progress"
            wb.save(path)
            wb.close()
            imported = read_bom(path, tracker=True)
            self.assertFalse(imported["warnings"])
            self.assertFalse(imported["rows"][0]["reviewed"])

    def test_csv_round_trip_preserves_counts_and_drive_links(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        project["parts"][0]["pdfUrl"] = "https://drive.google.com/file/d/example/view"
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tracker.csv"
            write_tracker(project, path)
            result = read_bom(path, tracker=True)
            self.assertFalse(result["warnings"])
            for part, row in zip([p for p in project["parts"] if p["included"]], result["rows"]):
                self.assertEqual(row["partId"], part["id"])
                self.assertEqual(row["quantity"], part["quantity"])
                self.assertEqual(row["cut"], part["cut"])
            self.assertEqual(result["rows"][0]["pdfUrl"], project["parts"][0]["pdfUrl"])

    def test_xlsx_hyperlinks_keep_target_not_label(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tracker.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(["Part", "Material", "Required", "Qty Cut", "PDF link", "Rev"])
            ws.append(["Rib 1", "Balsa", 4, 2, "Open drawing", "A"])
            ws["A2"].hyperlink = "https://example.com/cad"
            ws["E2"].hyperlink = "https://drive.google.com/file/d/example/view"
            ws.append(["Rib 2", "Ply", 2, 0, '=HYPERLINK("https://example.com/part.pdf", "PDF")', "A"])
            wb.save(path)
            wb.close()
            result = read_bom(path, tracker=True)
            self.assertEqual(result["rows"][0]["name"], "Rib 1")
            self.assertEqual(result["rows"][0]["pdfUrl"], "https://drive.google.com/file/d/example/view")
            self.assertEqual(result["rows"][1]["pdfUrl"], "https://example.com/part.pdf")

    def test_invalid_counts_skip_rows_and_status_text_is_not_a_count(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tracker.csv"
            path.write_text("Part,Required,Cut\nA,4,-1\nB,2,done\nC,3,1.5\nD,3,1\n")
            result = read_bom(path, tracker=True)
            self.assertEqual([row["name"] for row in result["rows"]], ["D"])
            self.assertEqual(len(result["warnings"]), 3)

    def test_unsafe_links_are_not_imported(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tracker.csv"
            path.write_text("Part,PDF,Cut\nA,file:///C:/bad.exe,0\n")
            result = read_bom(path, tracker=True)
            self.assertNotIn("pdfUrl", result["rows"][0])
            self.assertEqual(len(result["warnings"]), 1)

    def test_exported_user_text_is_not_a_spreadsheet_formula(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        project["parts"][0]["name"] = "=1+1"
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "tracker.csv"
            write_tracker(project, path)
            with path.open(encoding="utf-8-sig", newline="") as f:
                rows = list(csv.DictReader(f))
            self.assertEqual(rows[0]["Part Name"], "'=1+1")
            self.assertEqual(read_bom(path, tracker=True)["rows"][0]["name"], "=1+1")

    def test_master_tab_is_selected_over_summary_and_template_without_inventing_counts(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "master.xlsx"
            wb = openpyxl.Workbook()
            wb.active.title = "P3 Greenlight Tracker"
            wb.active.append(["Project summary"])
            template = wb.create_sheet("Template")
            template.append(TRACKER_HEADERS[:10])
            template.append(["Template rib"])
            ws = wb.create_sheet("Laser-Cutting Part Status Track")
            ws.append(TRACKER_HEADERS[:10])
            ws.append(
                [
                    "Rib 2",
                    "Wing",
                    "CAD part",
                    "A",
                    "Not Ready",
                    "Cut file",
                    "Balsa",
                    "Cut Successfully",
                    None,
                    4,
                ]
            )
            ws["C2"].hyperlink = "https://github.com/team/cad/blob/main/Rib.SLDPRT"
            ws["F2"].hyperlink = "https://drive.google.com/file/d/cut/view"
            wb.save(path)
            wb.close()
            result = read_bom(path, tracker=True)
            self.assertEqual(len(result["rows"]), 1)
            row = result["rows"][0]
            self.assertEqual(row["name"], "Rib 2")
            self.assertEqual(row["notes"], "4")
            self.assertEqual(row["cutStatus"], "Cut Successfully")
            self.assertFalse(row["reviewed"])
            self.assertNotIn("cut", row)
            self.assertNotIn("quantity", row)
            self.assertNotIn("spare", row)
            self.assertIn("github.com", row["cadUrl"])
            self.assertIn("drive.google.com", row["pdfUrl"])
            self.assertIn("Laser-Cutting Part Status Track", result["warnings"][0])

    def test_export_matches_master_headers_and_keeps_required_spares_and_dates_separate(self):
        project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())
        p = project["parts"][0]
        p.update(
            quantity=4,
            spare=2,
            cut=4,
            cutDate="2026-12-01",
            subsystem="Wing",
            cadFile="rib.SLDPRT",
            cadUrl="https://example.com/rib.SLDPRT",
        )
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "master.csv"
            write_tracker(project, path)
            with path.open(encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                self.assertEqual(reader.fieldnames, TRACKER_HEADERS)
                rows = list(reader)
            self.assertEqual(len(rows), sum(p["included"] for p in project["parts"]))
            self.assertEqual(rows[0]["Cut Status"], "Partly Cut")
            self.assertEqual(rows[0]["Remaining"], "2")
            row = read_bom(path, tracker=True)["rows"][0]
            for key in ("quantity", "spare", "cut", "cutDate", "subsystem", "cadFile", "cadUrl"):
                self.assertEqual(row[key], p[key])


if __name__ == "__main__":
    unittest.main()
