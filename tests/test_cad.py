import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cadquery as cq
from pypdf import PdfReader
from pypdf.generic import ContentStream

from backend.engine import extract_profile, face_polygon, import_step
from backend.files import export_one, export_parts, read_bom, safe_name, write_pdf
from backend.step import step_occurrences


class GeometryTests(unittest.TestCase):
    def test_plate_hole_profile_and_pdf_scale(self):
        solid = cq.Workplane("XY").rect(100, 50).extrude(3).faces(">Z").workplane().hole(10).val()
        profile, thickness, issue = extract_profile(solid)
        self.assertIsNone(issue)
        self.assertAlmostEqual(thickness, 3)
        self.assertEqual(len(profile["loops"]), 2)
        self.assertAlmostEqual(profile["width"], 100)
        self.assertAlmostEqual(profile["height"], 50)
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "part.pdf"
            write_pdf(profile, path, "plate")
            doc = PdfReader(path)
            self.assertEqual(len(doc.pages), 1)
            self.assertAlmostEqual(float(doc.pages[0].mediabox.width), 110 * 72 / 25.4, places=3)
            self.assertAlmostEqual(float(doc.pages[0].mediabox.height), 80.4 * 72 / 25.4, places=3)
            ops = ContentStream(doc.pages[0].get_contents(), doc).operations
            self.assertEqual(sum(op == b"h" for _, op in ops), 2)
            self.assertFalse(any(op in (b"Tj", b"TJ", b"Do") for _, op in ops))
            xs = [float(v[0]) for v, op in ops if op in (b"m", b"l")]
            self.assertAlmostEqual(max(xs) - min(xs), 100 * 72 / 25.4, places=3)

    def test_rotated_plate(self):
        solid = (
            cq.Workplane("XY")
            .rect(80, 40)
            .extrude(2)
            .val()
            .rotate((0, 0, 0), (1, 1, 0), 37)
            .translate((500, -200, 90))
        )
        profile, t, issue = extract_profile(solid)
        self.assertIsNone(issue)
        self.assertAlmostEqual(t, 2)
        self.assertIsNotNone(profile)

    def test_rejects_blind_pocket(self):
        solid = cq.Workplane("XY").box(100, 50, 3).faces(">Z").workplane().circle(5).cutBlind(-1).val()
        self.assertIsNone(extract_profile(solid)[0])

    def test_rejects_taper(self):
        solid = cq.Workplane("XY").rect(100, 50).workplane(offset=3).rect(98, 48).loft().val()
        self.assertIsNone(extract_profile(solid)[0])

    def test_taper_has_explicit_side_view_option(self):
        solid = cq.Workplane("XY").rect(100, 50).workplane(offset=3).rect(99, 49).loft().val()
        profile, t, warning = extract_profile(solid, allow_projection=True)
        self.assertAlmostEqual(t, 3)
        self.assertEqual(profile["method"], "side-view")
        self.assertIn("two faces", warning)
        self.assertAlmostEqual(profile["choices"]["larger"]["width"], 100)
        self.assertAlmostEqual(profile["choices"]["smaller"]["width"], 99)
        self.assertAlmostEqual(profile["choices"]["smaller"]["height"], 49)
        self.assertAlmostEqual(profile["width"], 100)
        self.assertAlmostEqual(profile["height"], 50)
        self.assertEqual(len(profile["cutLines"]), 2)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "side-view.pdf"
            write_pdf(profile, path, "tapered plate")
            doc = PdfReader(path)
            ops = ContentStream(doc.pages[0].get_contents(), doc).operations
            self.assertEqual(sum(op == b"h" for _, op in ops), 2)

    def test_narrow_brace_is_sheet_stock(self):
        solid = cq.Workplane("XY").rect(12.7, 76.2).extrude(3.175).val()
        profile, t, warning = extract_profile(solid)
        self.assertIsNotNone(profile)
        self.assertIsNone(warning)
        self.assertAlmostEqual(t, 3.175)

    def test_sampled_wire_slivers_do_not_add_holes(self):
        outer = [(0, 0), (10, 0), (10, 10), (0, 10)]
        hole = [(2, 2), (2, 4), (4, 4), (4, 2), (2, 2), (1, 2), (1, 1.999), (0.999, 2), (1, 2), (2, 2)]
        polygon = face_polygon([outer, hole])
        self.assertTrue(polygon.is_valid)
        self.assertEqual(len(polygon.interiors), 1)
        self.assertAlmostEqual(polygon.area, 96)

    def test_small_real_holes_are_preserved(self):
        outer = [(0, 0), (10, 0), (10, 10), (0, 10)]
        tiny_hole = [(2, 2), (2, 2.001), (2.001, 2.001), (2.001, 2)]
        polygon = face_polygon([outer, tiny_hole])
        self.assertEqual(len(polygon.interiors), 1)
        self.assertAlmostEqual(polygon.area, 100 - 0.000001)

    def test_significant_split_contour_is_not_silently_repaired(self):
        outer = [(0, 0), (10, 0), (10, 10), (0, 10)]
        hole = [(2, 2), (2, 4), (4, 4), (4, 2), (2, 2), (1, 2), (1, 1), (0, 2), (1, 2), (2, 2)]
        self.assertIsNone(face_polygon([outer, hole]))

    def test_side_view_omits_coincident_edges_within_sampling_tolerance(self):
        solid = cq.Workplane("XY").rect(100, 50).workplane(offset=3).rect(99.99, 49.99).loft().val()
        profile, _, warning = extract_profile(solid, allow_projection=True)
        self.assertIsNotNone(warning)
        self.assertEqual(len(profile["cutLines"]), 1)
        self.assertAlmostEqual(profile["width"], 100)

    def test_crossing_tapered_faces_export_one_side_view_silhouette(self):
        solid = (
            cq.Workplane("XY").rect(100, 50).workplane(offset=3).center(0.2, 0).rect(100, 49.8).loft().val()
        )
        profile, _, warning = extract_profile(solid, allow_projection=True)
        self.assertEqual(profile["projection"], "silhouette")
        self.assertEqual(len(profile["cutLines"]), 1)
        self.assertAlmostEqual(profile["width"], 100.2)
        self.assertIn("two faces", warning)

    def test_edge_pocket_is_not_mistaken_for_a_slight_taper(self):
        solid = (
            cq.Workplane("XY")
            .box(100, 50, 3)
            .faces(">Z")
            .workplane()
            .center(-48, 0)
            .rect(8, 10)
            .cutBlind(-1)
            .val()
        )
        self.assertIsNone(extract_profile(solid, allow_projection=True)[0])

    def test_side_view_does_not_turn_a_blind_pocket_into_a_through_hole(self):
        solid = cq.Workplane("XY").box(100, 50, 3).faces(">Z").workplane().circle(5).cutBlind(-1).val()
        self.assertIsNone(extract_profile(solid, allow_projection=True)[0])

    def test_rejects_bevel(self):
        solid = cq.Workplane("XY").box(100, 50, 3).edges(">Z").chamfer(0.5).val()
        self.assertIsNone(extract_profile(solid)[0])

    def test_step_assembly_occurrences_and_placement(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "assy.step"
            shape = cq.Workplane("XY").rect(60, 30).extrude(2)
            assy = (
                cq.Assembly(name="root")
                .add(shape, name="Plate-A")
                .add(shape, name="Plate-B", loc=cq.Location(cq.Vector(0, 100, 0)))
            )
            assy.export(str(path))
            project = import_step(path)
            self.assertEqual(len(project["parts"]), 1)
            self.assertEqual(project["parts"][0]["quantity"], 2)
            self.assertEqual(set(project["parts"][0]["sourceNames"]), {"Plate-A", "Plate-B"})
            mins = [min(p["mesh"]["vertices"][1::3]) for p in project["parts"][0]["instances"]]
            self.assertAlmostEqual(max(mins) - min(mins), 100)
            self.assertTrue(all(p["profile"] for p in project["parts"]))

    def test_native_file_rejected(self):
        with self.assertRaisesRegex(ValueError, "Native SolidWorks"):
            import_step("part.sldprt")

    def test_nested_repeated_components_keep_world_placement(self):
        plate = cq.Workplane("XY").box(60, 30, 2)
        sub = cq.Assembly(name="Wing").add(plate, name="Rib", loc=cq.Location(cq.Vector(10, 20, 0)))
        assembly = cq.Assembly(name="Aircraft")
        assembly.add(sub, name="Left", loc=cq.Location(cq.Vector(100, 0, 0)))
        assembly.add(sub, name="Right", loc=cq.Location(cq.Vector(0, 200, 0), cq.Vector(0, 0, 1), 90))
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "nested.step"
            assembly.export(str(path))
            with patch("backend.engine.extract_profile", wraps=extract_profile) as check:
                events = []
                project = import_step(path, lambda *args: events.append(args))
            self.assertEqual(check.call_count, 1)
            self.assertEqual([event[1:] for event in events if len(event) > 1], [(0, 2), (1, 2)])
        self.assertEqual(len(project["parts"]), 1)
        part = project["parts"][0]
        self.assertEqual(part["quantity"], 2)
        self.assertEqual(len({p["id"] for p in part["instances"]}), 2)
        centers = []
        for instance in part["instances"]:
            vertices = instance["mesh"]["vertices"]
            centers.append([(min(vertices[i::3]) + max(vertices[i::3])) / 2 for i in range(3)])
            self.assertAlmostEqual(part["thickness"], 2)
        for actual, expected in zip(centers, [[110, 20, 0], [-20, 210, 0]]):
            for value, target in zip(actual, expected):
                self.assertAlmostEqual(value, target, places=4)

    def test_face_styling_and_generated_names_do_not_replace_products(self):
        from cadquery.occ_impl.exporters.assembly import exportStepMeta

        plate = cq.Workplane("XY").box(60, 30, 2).val()
        assembly = cq.Assembly(name="Aircraft").add(plate, name="Wing_Rib")
        for i, face in enumerate(plate.Faces()):
            assembly["Wing_Rib"].addSubshape(
                face, name=f"Construction_face_{i}", color=cq.Color("red"), layer="CAD styling"
            )
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "styled.step"
            exportStepMeta(assembly, str(path))
            text = path.read_text()
            text, count = re.subn(r"(NEXT_ASSEMBLY_USAGE_OCCURRENCE\('[^']*',)\s*'[^']*'", r"\1'NAUO1'", text)
            self.assertGreater(count, 0)
            path.write_text(text)
            occurrences = list(step_occurrences(path))
            project = import_step(path)
        self.assertEqual(len(occurrences), 1)
        self.assertEqual(len(project["parts"]), 1)
        self.assertIn("Wing_Rib", project["parts"][0]["name"])
        self.assertNotIn("NAUO", project["parts"][0]["name"])
        self.assertEqual(len(project["parts"][0]["profile"]["loops"]), 1)

    def test_single_part_step_is_supported(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "plate.step"
            cq.exporters.export(cq.Workplane("XY").box(60, 30, 2), str(path))
            project = import_step(path)
        self.assertEqual(len(project["parts"]), 1)
        self.assertAlmostEqual(project["parts"][0]["thickness"], 2)


class HandoffTests(unittest.TestCase):
    def setUp(self):
        self.project = json.loads((Path(__file__).parents[1] / "src/demo.json").read_text())

    def test_pdf_grain_metadata_leaves_the_cut_stream_unchanged(self):
        part = self.project["parts"][0]
        streams = set()
        with tempfile.TemporaryDirectory() as d:
            for rule, angle in [("parallel", 0), ("perpendicular", -22.5), ("free", 45)]:
                part.update(grain=rule, grainAngle=angle)
                path = Path(d) / f"{rule}.pdf"
                export_one(self.project, part["id"], path)
                doc = PdfReader(path)
                self.assertEqual(doc.metadata.author, "CutPilot")
                self.assertEqual(doc.metadata["/Keywords"], f"CutPilot:grain:v1:{rule}:{angle}")
                streams.add(doc.pages[0].get_contents().get_data())
        self.assertEqual(len(streams), 1)

    def test_invalid_grain_settings_do_not_produce_a_batch(self):
        part = self.project["parts"][0]
        with tempfile.TemporaryDirectory() as d:
            for angle in (float("nan"), float("inf"), True, None, "90"):
                part["grainAngle"] = angle
                with self.assertRaisesRegex(ValueError, "Invalid grain"):
                    export_parts(self.project, d, part_ids=[part["id"]])
            self.assertFalse(list(Path(d).iterdir()))

    def test_batch_remaining_and_no_state_change(self):
        before = json.dumps(self.project)
        with tempfile.TemporaryDirectory() as d:
            result = export_parts(self.project, d, True)
            root = Path(result["directory"])
            manifest = json.loads((root / "manifest.json").read_text())
            self.assertEqual(
                result["parts"], sum(p["quantity"] - p["cut"] for p in self.project["parts"] if p["included"])
            )
            self.assertFalse(manifest["kerfApplied"])
            for row in manifest["parts"]:
                self.assertTrue((root / row["pdf"]).exists())
            self.assertFalse(list(root.rglob("*balsanest*")))
            self.assertEqual(before, json.dumps(self.project))

    def test_repeated_labels_keep_the_exact_pdf_stem(self):
        parts = self.project["parts"][:2]
        for part, rule in zip(parts, ["parallel", "perpendicular"]):
            part.update(
                name="HT Rib 04",
                included=True,
                reviewed=True,
                material="Balsa",
                stockThickness=3,
                grain=rule,
                grainAngle=15,
            )
        with tempfile.TemporaryDirectory() as d:
            result = export_parts(self.project, d, part_ids=[part["id"] for part in parts])
            root = Path(result["directory"])
            rows = json.loads((root / "manifest.json").read_text())["parts"]
            self.assertEqual(len({row["pdf"] for row in rows}), 2)
            for row in rows:
                self.assertTrue((root / row["pdf"]).exists())
                self.assertEqual(Path(row["pdf"]).stem, "HT Rib 04")
                self.assertEqual(row["part"], "HT Rib 04")
                self.assertEqual(
                    PdfReader(root / row["pdf"]).metadata["/Keywords"], f"CutPilot:grain:v1:{row['grain']}:15"
                )

    def test_unreviewed_export_blocked_without_output(self):
        self.project["parts"][3]["reviewed"] = False
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(ValueError, "Review"):
                export_parts(self.project, d, part_ids=[self.project["parts"][3]["id"]])
            self.assertEqual(list(Path(d).iterdir()), [])

    def test_bulk_exports_only_reviewed_including_previously_cut_parts(self):
        self.project["parts"][3]["reviewed"] = False
        before = json.dumps(self.project)
        with tempfile.TemporaryDirectory() as d:
            result = export_parts(self.project, d)
            expected = [p for p in self.project["parts"] if p["included"] and p["reviewed"]]
            self.assertEqual(result["files"], len(expected))
            self.assertEqual(result["parts"], sum(p["quantity"] for p in expected))
            self.assertEqual(set(result["partIds"]), {p["id"] for p in expected})
        self.assertEqual(json.dumps(self.project), before)

    def test_individual_export_only_writes_requested_part(self):
        part = self.project["parts"][0]
        with tempfile.TemporaryDirectory() as d:
            result = export_parts(self.project, d, part_ids=[part["id"]])
            self.assertEqual(result["files"], 1)
            self.assertEqual(result["partIds"], [part["id"]])
            self.assertEqual(len(list(Path(result["directory"]).rglob("*.pdf"))), 1)

    def test_csv_and_xlsx(self):
        import openpyxl

        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "bom.csv"
            path.write_text("Part Number;Material;QTY;Revision\nPlate-A;Balsa;3;B\nPlate-B;Ply;-4;A\n")
            result = read_bom(path)
            self.assertEqual(result["rows"][0]["quantity"], 3)
            self.assertEqual(len(result["warnings"]), 1)
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(["Part Number", "Material", "QTY"])
            ws.append(["Plate-A", "Balsa", 3])
            xp = Path(d) / "bom.xlsx"
            wb.save(xp)
            self.assertEqual(read_bom(xp)["rows"][0]["quantity"], 3)

    def test_filename_safety(self):
        self.assertNotIn("/", safe_name("../../rib"))
        self.assertEqual(safe_name("CON"), "part_CON")


if __name__ == "__main__":
    unittest.main()
