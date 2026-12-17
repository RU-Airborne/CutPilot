"""Integration against an explicit BalsaNest checkout (no source vendoring).

python scripts/check_balsanest.py /path/to/BalsaNest [--check-grain]
Use --check-grain with a checkout that reads CutPilot PDF metadata.
Needs svgpathtools and pymupdf in addition to backend requirements.
"""

import json
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
import cadquery as cq
from core.importer import PdfPartImporter
from core.models import PartRequest, SheetSpec
from core.variants import allowed_rotations, build_variants

from backend.engine import extract_profile
from backend.files import export_parts, write_pdf

with tempfile.TemporaryDirectory() as d:
    project = json.loads((root / "src/demo.json").read_text())
    next(p for p in project["parts"] if p["included"] and p["reviewed"])["name"] = "HT Rib 04"
    for p, (rule, angle) in zip(
        project["parts"], [("parallel", 30), ("perpendicular", -22.5), ("free", 45), ("perpendicular", 0)]
    ):
        p.update(grain=rule, grainAngle=angle)
    exported = export_parts(project, d)
    batch = Path(exported["directory"])
    manifest = json.loads((batch / "manifest.json").read_text())
    for row in manifest["parts"]:
        part = PdfPartImporter(0.015, 0).load(
            PartRequest(file=batch / row["pdf"], quantity=row["quantity"], weld_distance=0)
        )
        assert part.display_name == row["part"], (part.display_name, row["part"])
        assert abs(part.base_width_in * 25.4 - row["widthMm"]) < 0.02
        assert abs(part.base_height_in * 25.4 - row["heightMm"]) < 0.02
        source = next(p for p in project["parts"] if p["id"] == row["partId"])
        assert len(part.geometry.interiors) == len(source["profile"]["loops"]) - 1
        assert not part.notes, part.notes
        if "--check-grain" in sys.argv:
            assert part.request.grain == source["grain"]
            assert part.request.grain_angle_deg == -source["grainAngle"]
            for axis in ("x", "y"):
                sheet = SheetSpec(32, 18, grain_axis=axis, allow_mirror=True)
                if source["grain"] == "free":
                    assert allowed_rotations(part, sheet) == [0, 90, 180, 270]
                    continue
                # Rotate the actual guide shown by CutPilot into sheet coordinates.
                guide = source["grainAngle"] + (90 if source["grain"] == "perpendicular" else 0)
                variants = build_variants(part, sheet)
                assert variants
                for v in variants:
                    direction = v.angle_deg + (guide if v.mirrored else -guide)
                    assert direction % 180 == (0 if axis == "x" else 90), (row["part"], axis, direction)
    # A tiny slot only 2 mm above the outer boundary must not be treated as a watermark.
    profile = {
        "loops": [[[0, 0], [100, 0], [100, 50], [0, 50]], [[10, 2], [13, 2], [13, 5], [10, 5]]],
        "width": 100,
        "height": 50,
        "tolerance": 0.01,
    }
    path = Path(d) / "near-bottom-slot.pdf"
    write_pdf(profile, path, "small slot")
    part = PdfPartImporter(0.015, 0).load(PartRequest(file=path, quantity=1, weld_distance=0))
    assert len(part.geometry.interiors) == 1, part.notes
    assert not part.notes, part.notes
    # A side-view export retains the true front/back edges of a tapered rib.
    # The nesting importer's close-line merge must recover one outer contour.
    tapered = cq.Workplane("XY").rect(100, 50).workplane(offset=3).rect(99.8, 49.8).loft().val()
    tapered = tapered.cut(cq.Workplane("XY").cylinder(10, 3).val())
    profile, thickness, warning = extract_profile(tapered, allow_projection=True)
    assert profile and profile["method"] == "side-view" and warning
    path = Path(d) / "tapered-side-view.pdf"
    write_pdf(profile, path, "tapered rib")
    part = PdfPartImporter(0.015).load(PartRequest(file=path, quantity=2))
    assert abs(part.base_width_in * 25.4 - 100) < 0.02
    assert abs(part.base_height_in * 25.4 - 50) < 0.02
    assert len(part.geometry.interiors) == 1
    assert any("welding" in note for note in part.notes), part.notes
print(
    "BalsaNest compatibility passed: PDF dimensions, holes, small slots, and tapered side-view line merging."
)
if "--check-grain" in sys.argv:
    print("Grain rules passed for both sheet axes, including mirrored variants.")
