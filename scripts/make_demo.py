"""Generate a synthetic example, not an aircraft manufacturing design."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cadquery as cq

from backend.engine import import_step

root = Path(__file__).resolve().parents[1]
# Rounded flat ribs with actual through holes. Each assembly occurrence has a name.
rib = (
    cq.Workplane("XZ")
    .ellipse(95, 20)
    .extrude(3)
    .faces(">Y")
    .workplane()
    .pushPoints([(-48, 0), (0, 0), (48, 0)])
    .hole(18)
)
assy = cq.Assembly(name="Training wing")
for i in range(7):
    assy.add(rib, name=f"Rib-{i + 1:02}", loc=cq.Location(cq.Vector(0, i * 55, 0)))
spar = cq.Workplane("XY").box(3, 350, 12)
assy.add(spar, name="Front spar", loc=cq.Location(cq.Vector(-30, 165, 0)))
assy.add(spar, name="Rear spar", loc=cq.Location(cq.Vector(35, 165, 0)))
# A cylinder is deliberately not exportable.
assy.add(cq.Workplane("XY").cylinder(18, 5), name="Mount pin", loc=cq.Location(cq.Vector(0, 0, 25)))
assy.export(str(root / "examples" / "training-wing.step"))
project = import_step(root / "examples" / "training-wing.step")
project["name"] = "Training wing"
project["demo"] = True
for i, p in enumerate(project["parts"]):
    p["material"] = "Balsa" if "Rib" in p["name"] else "Basswood"
    p["reviewed"] = bool(p["profile"])
    p["cut"] = 1 if i in (0, 1, 2, 7) and p["profile"] else 0
    p["revision"] = "A"
(root / "src" / "demo.json").write_text(json.dumps(project, separators=(",", ":")))
(root / "examples" / "training-wing.csv").write_text(
    "Part Number,Material,Revision,Quantity,Grain\n"
    + "".join(f"{p['sourceName']},{p['material']},A,1,parallel\n" for p in project["parts"])
)
print([(p["name"], p["thickness"], p["issue"]) for p in project["parts"]])
