from __future__ import annotations

import csv
import io
import json
import math
import re
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from shapely.geometry import Polygon


def safe_name(value):
    name = re.sub(r"[^\w .-]+", "_", str(value), flags=re.UNICODE).strip(" .")[:70]
    if not name or name.upper().split(".")[0] in {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *[f"COM{i}" for i in range(10)],
        *[f"LPT{i}" for i in range(10)],
    }:
        name = "part_" + name
    return name


def stock_thickness(part):
    value = part.get("stockThickness")
    return part.get("thickness") if value is None else value


def valid_thickness(value):
    return type(value) in (int, float) and math.isfinite(value) and 0 < value <= 1000


def checked_profile(profile):
    loops = profile.get("loops", [])
    if not loops or len(loops) > 5000:
        raise ValueError("Missing or excessive cutting contours.")
    for loop in loops:
        if len(loop) < 3 or len(loop) > 200000:
            raise ValueError("Invalid contour length.")
        for point in loop:
            if len(point) != 2 or not all(
                isinstance(v, (int, float)) and math.isfinite(v) and abs(v) < 100000 for v in point
            ):
                raise ValueError("Invalid contour coordinates.")
    poly = Polygon(loops[0], loops[1:])
    if not poly.is_valid or poly.area <= 0:
        raise ValueError("Cut contours are intersecting or invalid.")
    lines = profile.get("cutLines")
    if lines is not None:
        if (
            profile.get("method") != "side-view"
            or not isinstance(lines, list)
            or not 1 <= len(lines) <= 10000
        ):
            raise ValueError("Invalid side-view cutting lines.")
        for loop in lines:
            if (
                len(loop) < 3
                or len(loop) > 200000
                or any(
                    len(p) != 2
                    or not all(
                        isinstance(v, (int, float)) and math.isfinite(v) and abs(v) < 100000 for v in p
                    )
                    for p in loop
                )
            ):
                raise ValueError("Invalid side-view cutting contour.")
    return poly


def inches(mm_value):
    return None if mm_value is None else round(mm_value / 25.4, 12)


def write_pdf(profile, target, title, *, grain="free", grain_angle=0, thickness_in=None):
    checked_profile(profile)
    lines = profile.get("cutLines") or profile["loops"]
    x0 = min(x for loop in lines for x, y in loop)
    y0 = min(y for loop in lines for x, y in loop)
    x1 = max(x for loop in lines for x, y in loop)
    y1 = max(y for loop in lines for x, y in loop)
    margin = 5
    bottom = 25.4  # Keep small contours clear of downstream PDF watermark filters.
    width = x1 - x0
    height = y1 - y0
    if width <= 0 or height <= 0 or max(width, height) > 5000:
        raise ValueError("Part dimensions must be positive and at most 196.85 inches.")
    doc = canvas.Canvas(
        str(target), pagesize=((width + 2 * margin) * mm, (height + margin + bottom) * mm), pageCompression=1
    )
    doc.setTitle(title)
    doc.setAuthor("CutPilot")
    if thickness_in is not None:
        doc.setSubject(f"Stock thickness {thickness_in:.9g} in")
    # Store the reference axis (degrees CCW from +X), before applying the rule.
    # Keep it out of the page content so a laser sees only the cutting paths.
    doc.setKeywords(f"CutPilot:grain:v1:{grain}:{grain_angle}")
    doc.setStrokeColorRGB(0, 0, 0)
    doc.setLineWidth(0.1 * mm)
    # No text, page border, dimensions, shading, hidden edges or construction lines.
    for loop in lines:
        path = doc.beginPath()
        path.moveTo((loop[0][0] - x0 + margin) * mm, (loop[0][1] - y0 + bottom) * mm)
        for x, y in loop[1:]:
            path.lineTo((x - x0 + margin) * mm, (y - y0 + bottom) * mm)
        # Some vector importers ignore PDF's implicit close-path edge.
        # Write that edge explicitly so their stroke lists remain closed.
        path.lineTo((loop[0][0] - x0 + margin) * mm, (loop[0][1] - y0 + bottom) * mm)
        path.close()
        doc.drawPath(path, stroke=1, fill=0)
    doc.showPage()
    doc.save()


def export_parts(project, destination, only_remaining=False, part_ids=None):
    if project.get("exportBlocked"):
        raise ValueError("Import a SolidWorks STEP export to preserve assembly machining.")
    source = project.get("gitSource")
    if source and source.get("preparedCommit") != source.get("commit"):
        raise ValueError("Refresh this assembly from GitHub before exporting cutting files.")
    candidates = []
    selected = set(part_ids) if part_ids is not None else None
    known = {p["id"] for p in project.get("parts", [])}
    if selected is not None and (not selected or not selected <= known):
        raise ValueError("Choose at least one valid part to export.")
    for p in project.get("parts", []):
        if selected is not None and p["id"] not in selected:
            continue
        if not p.get("included"):
            if selected is not None:
                raise ValueError("Excluded parts cannot be exported.")
            continue
        quantity = p.get("quantity")
        cut = p.get("cut")
        spare = p.get("spare", 0)
        if (
            type(quantity) != int
            or type(cut) != int
            or type(spare) != int
            or not 0 <= spare <= 100000
            or not 0 <= cut <= 100000
            or not 1 <= quantity <= 100000
            or quantity + spare > 100000
        ):
            raise ValueError(f"Invalid quantities for {p.get('name', 'part')}.")
        count = max(0, quantity + spare - cut) if only_remaining else quantity + spare
        if count == 0:
            continue
        if (
            p.get("previousCut")
            or p.get("sourceStale")
            or not p.get("reviewed")
            or not p.get("profile")
            or not p.get("material", "").strip()
        ):
            if selected is not None:
                raise ValueError(
                    f"Review the profile and material for {p.get('name', 'part')} before exporting."
                )
            continue
        angle = p.get("grainAngle")
        if (
            p.get("grain") not in ("parallel", "perpendicular", "free")
            or type(angle) not in (int, float)
            or not math.isfinite(angle)
        ):
            raise ValueError("Invalid grain settings.")
        if not valid_thickness(stock_thickness(p)):
            raise ValueError("Invalid sheet thickness.")
        checked_profile(p["profile"])
        candidates.append((p, count))
    if not candidates:
        raise ValueError("There are no reviewed parts to export.")
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    # New, unique batch; never overwrite an earlier production export.
    root = Path(tempfile.mkdtemp(prefix=f"CutPilot-{datetime.now():%Y%m%d-%H%M%S}-", dir=destination))
    manifest = []
    try:
        for index, (p, count) in enumerate(candidates):
            thickness_in = inches(stock_thickness(p))
            group = f"{safe_name(p['material'])}-{thickness_in:.9g}in"
            folder = root / group
            folder.mkdir(exist_ok=True)
            # BalsaNest derives its default raster text from the filename.
            label = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", p["name"]).strip(" .")[:70].rstrip(" .")
            if not label or re.fullmatch(r"(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?", label, re.I):
                label = safe_name(p["name"])
            filename = label + ".pdf"
            if (folder / filename).exists():
                folder = folder / f"group-{index + 1:03d}"
                folder.mkdir()
            relative = (folder / filename).relative_to(root).as_posix()
            write_pdf(
                p["profile"],
                folder / filename,
                p["name"],
                grain=p["grain"],
                grain_angle=p["grainAngle"],
                thickness_in=thickness_in,
            )
            manifest.append(
                {
                    "partId": p["id"],
                    "part": p["name"],
                    "revision": p.get("revision", ""),
                    "material": p["material"],
                    "thicknessIn": thickness_in,
                    "cadThicknessIn": inches(p.get("thickness")),
                    "widthIn": inches(p["profile"]["width"]),
                    "heightIn": inches(p["profile"]["height"]),
                    # Retain unit-qualified keys for existing nesting integrations.
                    "thicknessMm": stock_thickness(p),
                    "cadThicknessMm": p.get("thickness"),
                    "quantity": count,
                    "required": p["quantity"],
                    "spare": p.get("spare", 0),
                    "grain": p["grain"],
                    "grainAngle": p["grainAngle"],
                    "pdf": relative,
                    "widthMm": p["profile"]["width"],
                    "heightMm": p["profile"]["height"],
                    "profileMethod": p["profile"].get("method", "verified-extrusion"),
                    "profileProjection": p["profile"].get("projection", "edges"),
                    "profileWarning": p.get("issue") or "",
                }
            )
        (root / "manifest.json").write_text(
            json.dumps(
                {"project": project["name"], "units": "in", "kerfApplied": False, "parts": manifest}, indent=2
            ),
            encoding="utf-8",
        )
        with (root / "cut-list.csv").open("w", newline="", encoding="utf-8-sig") as f:
            columns = [key for key in manifest[0] if not key.endswith("Mm")]
            writer = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(manifest)
        (root / "READ-ME.txt").write_text(
            "CutPilot vector PDFs at 1:1 scale. Dimensions and stock thickness are in inches.\n"
            "Nominal cutting contours; no kerf compensation.\n"
            "BalsaNest with CutPilot support reads the grain rule and reference angle from each PDF.\n"
            "Use cut-list.csv for quantities, material and grain.\n"
            "Set stock dimensions, spacing and laser kerf in your nesting software.\n"
            "Record completed quantities in CutPilot after cutting.\n",
            encoding="utf-8",
        )
    except Exception:
        shutil.rmtree(root)
        raise
    return {
        "directory": str(root),
        "files": len(candidates),
        "parts": sum(n for _, n in candidates),
        "partIds": [p["id"] for p, _ in candidates],
    }


def web_link(value):
    text = str(value).strip()
    # Sheets exports may retain HYPERLINK formulas; XLSX hyperlinks are resolved below.
    formula = re.match(r'^=HYPERLINK\(\s*"((?:[^"]|"")+)"\s*[,;]', text, re.I)
    if formula:
        text = formula.group(1).replace('""', '"')
    try:
        url = urlparse(text)
        if (
            len(text) <= 8192
            and url.scheme in ("http", "https")
            and url.netloc
            and not url.username
            and not url.password
        ):
            return text
    except ValueError:
        pass
    raise ValueError("PDF link must be an http or https URL.")


def export_one(project, part_id, filename):
    # Reuse the same readiness and geometry validation as a bulk export.
    with tempfile.TemporaryDirectory() as scratch:
        result = export_parts(project, scratch, part_ids=[part_id])
        batch = Path(result["directory"])
        manifest = json.loads((batch / "manifest.json").read_text(encoding="utf-8"))
        shutil.copyfile(batch / manifest["parts"][0]["pdf"], filename)
        return {**result, "directory": str(Path(filename).parent), "file": str(filename)}


TRACKER_FORMAT = json.loads(Path(__file__).with_name("tracker-format.json").read_text(encoding="utf-8"))
TRACKER_HEADERS = [*TRACKER_FORMAT["headers"], "CutPilot ID", "CAD link"]
ALIASES = {
    "partnumber": "name",
    "partno": "name",
    "partname": "name",
    "filename": "name",
    "name": "name",
    "part": "name",
    "material": "material",
    "swmaterial": "material",
    "revision": "revision",
    "rev": "revision",
    "versionoflasercutpart": "revision",
    "thicknessin": "stockThickness",
    "sheetthicknessin": "stockThickness",
    "stockthicknessin": "stockThickness",
    "thicknessmm": "stockThickness",
    "sheetthicknessmm": "stockThickness",
    "stockthicknessmm": "stockThickness",
    "quantity": "quantity",
    "qty": "quantity",
    "required": "quantity",
    "requiredquantity": "quantity",
    "qtyrequired": "quantity",
    "grain": "grain",
    "spare": "spare",
    "spares": "spare",
    "cutpilotid": "partId",
    "cut": "cut",
    "qtycut": "cut",
    "cutqty": "cut",
    "piecescut": "cut",
    "cutquantity": "cut",
    "pdf": "pdfUrl",
    "pdflink": "pdfUrl",
    "pdffile": "pdfUrl",
    "pdfurl": "pdfUrl",
    "linktopdf": "pdfUrl",
    "lasercutfile": "pdfUrl",
    "link": "pdfUrl",
    "notes": "notes",
    "comments": "notes",
    "subsystem": "subsystem",
    "cadfile": "cadFile",
    "cadlink": "cadUrl",
    "datecut": "cutDate",
    "cutstatus": "cutStatus",
    "cutready": "reviewed",
    "readytocut": "reviewed",
    "ready": "reviewed",
}


def header_key(value):
    return re.sub("[^a-z0-9]", "", str(value).lower())


def header_columns(row):
    return {i: ALIASES.get(header_key(value)) for i, value in enumerate(row)}


def read_bom(filename, tracker=False):
    path = Path(filename)
    warnings = []
    links = {}
    source = None
    if path.stat().st_size > 25 * 1024 * 1024:
        raise ValueError("Parts list exceeds 25 MB.")
    if path.suffix.lower() == ".xlsx":
        import openpyxl

        # Keep native hyperlink targets and HYPERLINK formulas, not only their display labels.
        wb = openpyxl.load_workbook(path, data_only=False, read_only=False)
        if tracker and "CutPilot source" in wb.sheetnames:
            marker, repo, branch, assembly, config = next(
                wb["CutPilot source"].iter_rows(min_row=1, max_row=1, max_col=5, values_only=True)
            )
            if marker != "CutPilot tracker v1" or not all(
                isinstance(v, str) and v for v in (repo, branch, assembly)
            ):
                wb.close()
                raise ValueError(
                    "The tracker has invalid project details. Export a fresh copy from CutPilot."
                )
            source = dict(repository=repo, branch=branch, assembly=assembly, configuration=config or "")
        candidates = []
        for candidate in wb:
            if source and candidate.title == "CutPilot source":
                continue
            for index, row in enumerate(candidate.iter_rows(max_row=min(candidate.max_row, 20)), 1):
                columns = header_columns([cell.value for cell in row])
                known = {key for key in columns.values() if key}
                if "name" in known:
                    candidates.append(
                        (
                            len(known),
                            candidate.title.lower() not in ("template", "example"),
                            candidate.title == "Laser-Cutting Part Status Track",
                            candidate.title,
                            index,
                        )
                    )
        if not candidates:
            wb.close()
            raise ValueError("No part tracker or BOM header was found in this workbook.")
        _, _, _, sheet_name, header_row = max(candidates)
        sheet = wb[sheet_name]
        if len(wb.sheetnames) > 1 + int(bool(source)):
            warnings.append(f"Reading the “{sheet_name}” tab.")
        if sheet.max_row > 50000 or sheet.max_column > 200:
            wb.close()
            raise ValueError("Parts list exceeds 50,000 rows or 200 columns.")
        data = [[cell.value for cell in row] for row in sheet.iter_rows(min_row=header_row)]
        links = {
            (cell.row - header_row + 1, cell.column): cell.hyperlink.target
            for row in sheet.iter_rows(min_row=header_row)
            for cell in row
            if cell.hyperlink and cell.hyperlink.target
        }
        formulas = [
            (cell.row, cell.column)
            for row in sheet.iter_rows(min_row=header_row)
            for cell in row
            if cell.data_type == "f" and not str(cell.value).upper().startswith("=HYPERLINK(")
        ]
        if formulas:
            # Use Excel/Sheets' cached formula results; never execute spreadsheet formulas.
            cached = openpyxl.load_workbook(path, data_only=True, read_only=True)
            values = list(cached[sheet_name].values)
            cached.close()
            for r, c in formulas:
                value = values[r - 1][c - 1]
                data[r - header_row][c - 1] = value if value is not None else data[r - header_row][c - 1]
        wb.close()
    elif path.suffix.lower() in (".csv", ".tsv", ".txt"):
        text = path.read_text(encoding="utf-8-sig")
        try:
            dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        data = list(csv.reader(io.StringIO(text), dialect))
    else:
        raise ValueError("Use .xlsx or a UTF-8 CSV/TSV BOM. Convert legacy .xls to .xlsx or CSV in Excel.")
    if not data:
        raise ValueError("The BOM is empty.")
    if len(data) > 50001:
        raise ValueError("Parts list exceeds 50,000 rows.")
    columns = header_columns(data[0])
    in_inches = any(
        key == "stockThickness" and header_key(data[0][i]).endswith("in")
        for i, key in columns.items()
    )
    if "name" not in columns.values():
        raise ValueError("BOM needs a Part Number, Part Name, File Name or Name column in the first row.")
    known = [key for key in columns.values() if key]
    if len(known) != len(set(known)):
        raise ValueError(
            "Multiple columns map to the same field. Keep one Part, Material, Revision, Required, Cut and PDF link column each."
        )
    if tracker and "cut" not in known:
        warnings.append(
            "No numeric Cut column found. "
            + (
                "The import preview lets you use the required quantity for “Cut Successfully” rows."
                if "cutStatus" in known
                else "Cut counts will stay unchanged."
            )
        )
    rows = []
    for lineno, values in enumerate(data[1:], 2):
        row = {}
        for i, key in columns.items():
            if not key or i >= len(values):
                continue
            value = links.get((lineno, i + 1), values[i]) if key == "pdfUrl" else values[i]
            if value is not None and str(value).strip():
                row[key] = (
                    value.date().isoformat()
                    if key == "cutDate" and isinstance(value, datetime)
                    else str(value).strip()
                )
            if key == "cadFile" and (lineno, i + 1) in links:
                row["cadUrl"] = links[(lineno, i + 1)]
        if not row.get("name"):
            continue
        invalid = False
        for field, minimum in [("quantity", 1), ("cut", 0), ("spare", 0)]:
            if field not in row:
                continue
            try:
                n = float(row[field])
                if not n.is_integer() or not minimum <= n <= 100000:
                    raise ValueError()
                row[field] = int(n)
            except ValueError:
                warnings.append(
                    f"Row {lineno}: invalid {field} " + ("— row skipped." if tracker else "ignored.")
                )
                row.pop(field)
                invalid = True
        if tracker and invalid:
            continue
        if "stockThickness" in row:
            try:
                thickness = float(row["stockThickness"])
                if in_inches:
                    thickness = round(thickness * 25.4, 9)
                if not valid_thickness(thickness):
                    raise ValueError()
                row["stockThickness"] = thickness
            except ValueError:
                warnings.append(
                    f"Row {lineno}: invalid sheet thickness in {'inches' if in_inches else 'mm'} "
                    + ("— row skipped." if tracker else "ignored.")
                )
                row.pop("stockThickness")
                if tracker:
                    continue
        if "grain" in row:
            row["grain"] = row["grain"].lower()
            if row["grain"] not in ("parallel", "perpendicular", "free"):
                warnings.append(f"Row {lineno}: grain must be parallel, perpendicular or free.")
                row.pop("grain")
        for field in ("pdfUrl", "cadUrl"):
            if field in row:
                try:
                    row[field] = web_link(row[field])
                except ValueError:
                    warnings.append(
                        f"Row {lineno}: {'PDF' if field == 'pdfUrl' else 'CAD'} link is not a web URL; link ignored."
                    )
                    row.pop(field)
        if "reviewed" in row:
            flag = row["reviewed"].lower()
            if flag in ("ready", "true", "yes", "1"):
                row["reviewed"] = True
            elif flag in ("not ready", "in progress", "false", "no", "0"):
                row["reviewed"] = False
            else:
                row.pop("reviewed")
                warnings.append(f"Row {lineno}: unrecognized readiness value.")
        # Undo the single escaping apostrophe used by our own CSV writer.
        for field in ("name", "revision", "material", "notes", "subsystem", "cadFile"):
            value = row.get(field, "")
            if len(value) > 1 and value[0] == "'" and value[1] in "=+-@\t\r":
                row[field] = value[1:]
        rows.append(row)
    result = {"rows": rows, "warnings": warnings}
    if source:
        result["source"] = source
    return result


def tracker_rows(project):
    for p in project.get("parts", []):
        if not p.get("included"):
            continue
        q = p["quantity"]
        c = p["cut"]
        spare = p.get("spare", 0)
        if (
            type(q) != int
            or type(c) != int
            or type(spare) != int
            or not 0 <= spare <= 100000
            or not 0 <= c <= 100000
            or not 1 <= q <= 100000
            or q + spare > 100000
        ):
            raise ValueError("Invalid tracker quantities.")
        thickness = stock_thickness(p)
        if thickness is not None and not valid_thickness(thickness):
            raise ValueError("Invalid sheet thickness.")
        subsystem = p.get("subsystem") or " / ".join(p.get("assemblyPath", "").split("/")[1:-1])
        yield [
            p["name"],
            subsystem,
            p.get("cadFile") or p.get("sourceName", ""),
            p.get("revision", ""),
            "Ready" if p.get("reviewed") else "Not Ready",
            p.get("pdfUrl", ""),
            p.get("material", ""),
            "Cut Successfully" if c >= q + spare else "Partly Cut" if c else "Uncut",
            p.get("cutDate", ""),
            p.get("notes", ""),
            q,
            spare,
            c,
            max(0, q + spare - c),
            inches(thickness),
            p["id"],
            p.get("cadUrl", ""),
        ]


def write_tracker_xlsx(rows, path, source=None):
    import openpyxl
    from openpyxl.formatting.rule import FormulaRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.workbook.properties import CalcProperties
    from openpyxl.worksheet.datavalidation import DataValidation

    fmt = TRACKER_FORMAT
    wb = openpyxl.Workbook()
    # Excel measures column widths against the workbook's default font.
    wb._fonts[0] = Font(name=fmt["font"], size=fmt["bodySize"], color="FF" + fmt["text"])
    ws = wb.active
    ws.title = fmt["worksheet"]
    if source:
        # Keep the full, case-sensitive branch even when the Excel tab needs truncation.
        branch = source["branch"]
        ws.title = ("Laser cuts · " + re.sub(r"[\\/*?:\[\]]", "-", branch))[:31].rstrip("'")
        meta = wb.create_sheet("CutPilot source")
        meta.sheet_state = "hidden"
        fields = [
            "CutPilot tracker v1",
            source["repository"],
            branch,
            source["assembly"],
            source.get("configuration") or "",
        ]
        for index, text in enumerate(fields, 1):
            cell = meta.cell(1, index, text)
            cell.data_type = "s"
    wb.calculation = CalcProperties(
        calcMode="autoNoTable", iterate=True, iterateCount=100, iterateDelta=0.001
    )
    ws.sheet_format.defaultRowHeight = 15.75
    ws.sheet_format.defaultColWidth = 12.63
    ws.append(TRACKER_HEADERS)

    def fill(color):
        return PatternFill("solid", fgColor="FF" + color)

    def part_key(name):
        base = re.sub(r" · (?:body )?[1-9]\d*$", "", str(name))
        return re.sub(r"[^a-z0-9]", "", base.lower())

    part_fills = {part_key(name): fill(color) for color, names in fmt["partFills"].items() for name in names}
    white, green, stripe = (fill(fmt[k]) for k in ("background", "subsystemHeader", "subsystemStripe"))
    thin = Side(style="thin", color="FF" + fmt["text"])
    medium = Side(style="medium", color="FF" + fmt["text"])
    green_side = Side(style="thin", color="FF" + fmt["subsystemHeader"])
    grid = Border(top=thin, bottom=thin, left=thin, right=thin)
    green_grid = Border(top=green_side, bottom=green_side, left=green_side, right=green_side)
    header_border = Border(top=medium, left=medium, right=medium)
    header_font = Font(name=fmt["font"], size=fmt["headerSize"], bold=True, color="FF" + fmt["text"])
    body_fonts = {
        bold: Font(name=fmt["font"], size=fmt["bodySize"], bold=bold, color="FF" + fmt["text"])
        for bold in (False, True)
    }
    link_font = Font(name=fmt["font"], size=fmt["bodySize"], color="FF" + fmt["link"], underline="single")
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    left = Alignment(horizontal="left", vertical="center")
    for cell in ws[1]:
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.fill = green if cell.column == 2 else white
        cell.border = green_grid if cell.column == 2 else grid if cell.column == 10 else header_border
    ws.row_dimensions[1].height = fmt["rowHeight"]
    widths = fmt["widths"]
    for col, width in enumerate([*widths, 24, 40], 1):
        ws.column_dimensions[get_column_letter(col)].width = width
    for col in ("P", "Q"):
        ws.column_dimensions[col].hidden = True

    for row, values in enumerate(rows, 2):
        values = list(values)
        if values[7] == "Partly Cut":
            values[7] = "Cut In-Progress"
        if values[8]:
            try:
                values[8] = datetime.strptime(values[8], "%Y-%m-%d").date()
            except (ValueError, TypeError):
                pass
        ws.append(values)
        for cell in ws[row]:
            # Names and notes beginning with '=' must survive a round trip as text.
            if isinstance(cell.value, str):
                cell.data_type = "s"
            cell.font = body_fonts[cell.column in (4, 9)]
            cell.alignment = left if cell.column == 2 else center
            cell.border = green_grid if cell.column == 2 else grid
        name_fill = part_fills.get(part_key(values[0]))
        if name_fill:
            ws.cell(row, 1).fill = name_fill
        ws.cell(row, 2).fill = white if row % 2 == 0 else stripe
        ws.cell(row, 9).number_format = fmt["dateFormat"]
        ws.cell(row, 15).number_format = "0.####"
        for column, url in ((3, values[16]), (6, values[5])):
            if url:
                try:
                    ws.cell(row, column).hyperlink = web_link(url)
                    ws.cell(row, column).font = link_font
                except ValueError:
                    pass
        # Use the master row height unless wrapped content needs more room.
        lines = max(
            sum(max(1, math.ceil(len(line) / width)) for line in str(v or "").split("\n"))
            for v, width in zip(values, widths)
        )
        ws.row_dimensions[row].height = min(409, max(fmt["rowHeight"], 14 * lines))

    last = max(2, ws.max_row)
    ws.freeze_panes = "C2"
    ws.sheet_view.showGridLines = False
    # Keep the subsystem bands in row order when someone sorts the workbook.
    for parity, color in ((0, white), (1, stripe)):
        ws.conditional_formatting.add(
            f"B2:B{max(last, 1030)}", FormulaRule(formula=[f'AND($A2<>"",MOD(ROW(),2)={parity})'], fill=color)
        )
    for column, choices in fmt["choices"].items():
        validation = DataValidation(type="list", formula1='"' + ",".join(choices) + '"', allow_blank=True)
        validation.showErrorMessage = column in ("E", "H")
        ws.add_data_validation(validation)
        validation.add(f"{column}2:{column}{max(last, 1030)}")
    date_rule = DataValidation(
        type="custom",
        formula1='OR(NOT(ISERROR(DATEVALUE(I2))),AND(ISNUMBER(I2),LEFT(CELL("format",I2))="D"))',
        allow_blank=True,
    )
    ws.add_data_validation(date_rule)
    date_rule.add(f"I2:I{max(last, 1030)}")
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A3
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:1"
    ws.print_area = f"A1:O{last}"
    wb.save(path)
    wb.close()


def write_tracker(project, filename, format=None):
    def cell(value):
        if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")):
            return "'" + value
        return value

    path = Path(filename)
    rows = list(tracker_rows(project))
    if (format or path.suffix.lstrip(".")).lower() == "xlsx":
        write_tracker_xlsx(rows, path, project.get("gitSource"))
        return str(path)
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(TRACKER_HEADERS)
        for values in rows:
            writer.writerow([cell(value) for value in values])
    return str(path)
