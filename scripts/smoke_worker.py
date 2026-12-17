"""Exercise the actual bundled worker protocol, CAD import and PDF output."""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
command = [sys.argv[1]] if len(sys.argv) > 1 else [sys.executable, str(root / "backend/worker.py")]


def call(request):
    completed = subprocess.run(
        command, input=json.dumps(request), text=True, capture_output=True, check=True, timeout=180
    )
    result = json.loads(completed.stdout)
    assert result["ok"], result
    return result["result"]


# Exercise the native import mode used by GitHub STEP downloads on a machine
# without SolidWorks, including when running the installed Windows worker.
part = "Training.SLDPRT"
assembly = "Training.SLDASM"
key = part + "\nDefault"
shared = call({
    "action": "import-native",
    "source": {
        "repository": "sample/plane", "branch": "main", "assembly": assembly,
        "commit": "a" * 40, "files": {assembly: "b" * 40, part: "c" * 40},
    },
    "manifest": {
        "configuration": "Default", "assemblyFiles": [assembly],
        "definitions": [{
            "key": key, "configuration": "Default", "path": part,
            "dependencies": [part], "step": str(root / "examples/training-wing.step"),
        }],
        "occurrences": [{
            "key": key, "name": "Training-1",
            "frame": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
        }],
    },
})
assert not shared["partialImport"] and not shared["exportBlocked"]
assert sum(len(p["instances"]) for p in shared["parts"]) == 10

project = call({"action": "import", "path": str(root / "examples/training-wing.step")})
project = call({"action": "prepare-project", "project": project})
assert len(project["parts"]) == 3
assert sum(len(p.get("instances", [])) or 1 for p in project["parts"]) == 10
assert sum(p["quantity"] for p in project["parts"]) == 10
for p in project["parts"]:
    p["material"] = "Balsa"
    p["reviewed"] = p["profile"] is not None
project["parts"][0]["stockThickness"] = 3.175
project["parts"][1]["stockThickness"] = 6.35
project["parts"][0]["spare"] = 2
project["parts"][1]["spare"] = 1
with tempfile.TemporaryDirectory() as d:
    result = call({"action": "export", "project": project, "directory": d, "onlyRemaining": True})
    assert result["files"] == 2, result
    assert result["parts"] == 12, result
    assert len(list(Path(result["directory"]).rglob("*.pdf"))) == 2
    manifest = json.loads((Path(result["directory"]) / "manifest.json").read_text())["parts"]
    assert [row["thicknessMm"] for row in manifest[:2]] == [3.175, 6.35]
    assert [row["spare"] for row in manifest[:2]] == [2, 1]
    assert Path(manifest[0]["pdf"]).parent != Path(manifest[1]["pdf"]).parent
    single = call(
        {
            "action": "export-one",
            "project": project,
            "partId": project["parts"][0]["id"],
            "path": str(Path(d) / "single.pdf"),
        }
    )
    assert Path(single["file"]).is_file() and single["files"] == 1
    tracker = str(Path(d) / "tracker.csv")
    project["parts"][0]["pdfUrl"] = "https://example.com/rib.pdf"
    call({"action": "tracker-export", "project": project, "path": tracker})
    rows = call({"action": "tracker-import", "path": tracker})["rows"]
    assert len(rows) == 2
    assert rows[0]["pdfUrl"] == "https://example.com/rib.pdf"
    assert [row["stockThickness"] for row in rows[:2]] == [3.175, 6.35]
    assert [row["spare"] for row in rows[:2]] == [2, 1]
    workbook = str(Path(d) / "tracker.xlsx")
    call({"action": "tracker-export", "project": project, "path": workbook, "format": "xlsx"})
    excel_rows = call({"action": "tracker-import", "path": workbook})["rows"]
    assert [row["partId"] for row in excel_rows] == [row["partId"] for row in rows]
    assert [row["spare"] for row in excel_rows] == [2, 1]
    assert excel_rows[0]["pdfUrl"] == "https://example.com/rib.pdf"
    assert all(i.get("sheetBasis") for p in project["parts"] if p["profile"] for i in p.get("instances", [p]))
print(
    "Worker smoke passed: 10 placements grouped into 3 parts; 2 PDFs cover 9 required + 3 spare pieces; tracker round trip passed."
)
