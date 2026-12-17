"""Single request worker. JSON input on stdin, response on stdout.

Native CAD libraries sometimes print to stdout. Redirect their file descriptor
while executing so the desktop IPC channel always receives exactly one JSON.
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def execute(request):
    action = request.get("action")
    if action == "prepare-project":
        from backend.grain import prepare_sheet_frames
        from backend.grouping import merge_identical

        return prepare_sheet_frames(merge_identical(request["project"]))
    if action == "import":
        from backend.engine import import_step
        from backend.grain import prepare_sheet_frames

        def report(message, completed=0, total=0):
            print(
                json.dumps(dict(message=message, completed=completed, total=total)),
                file=sys.stderr,
                flush=True,
            )

        project = import_step(request["path"], report)
        report("Preparing sheet orientations")
        return prepare_sheet_frames(project)
    if action == "import-native":
        from backend.native import import_native

        return import_native(request["manifest"], request["source"])
    if action == "bom":
        from backend.files import read_bom

        return read_bom(request["path"])
    if action == "tracker-import":
        from backend.files import read_bom

        return read_bom(request["path"], tracker=True)
    if action == "tracker-export":
        from backend.files import write_tracker

        return write_tracker(request["project"], request["path"], request.get("format"))
    if action == "export":
        from backend.files import export_parts

        return export_parts(
            request["project"],
            request["directory"],
            request.get("onlyRemaining", False),
            request.get("partIds"),
        )
    if action == "export-one":
        from backend.files import export_one

        return export_one(request["project"], request["partId"], request["path"])
    raise ValueError("Unknown CAD operation.")


def main():
    output = os.dup(1)
    try:
        os.dup2(2, 1)
        # Electron sends UTF-8 bytes, including when Windows uses an ANSI code page.
        request = json.load(sys.stdin.buffer)
        result = {"ok": True, "result": execute(request)}
    except Exception as exc:
        result = {"ok": False, "error": str(exc)}
    finally:
        sys.stdout.flush()
        os.dup2(output, 1)
        os.close(output)
    sys.stdout.buffer.write(json.dumps(result, allow_nan=False).encode("utf-8") + b"\n")
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
