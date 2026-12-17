"""Local CAD extraction. Geometry in mm; PDFs use 72 points per inch."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

import cadquery as cq
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from backend.contours import TOLERANCE, wire_points
from backend.grouping import merge_identical
from backend.mesh import DISPLAY_MESH_VERSION, display_tessellation
from backend.step import step_occurrences

MAX_SOLIDS = 500


def side_view_profile(face, opposite, plane):
    """Project both broad faces, preserving close true edges for downstream welding."""
    faces = []
    for side in (face, opposite):
        faces.append(
            [wire_points(side.outerWire(), plane)] + [wire_points(w, plane) for w in side.innerWires()]
        )
    minx = min(p[0] for loops in faces for loop in loops for p in loop)
    miny = min(p[1] for loops in faces for loop in loops for p in loop)
    faces = [
        [[[round(x - minx, 6), round(y - miny, 6)] for x, y in loop] for loop in loops] for loops in faces
    ]
    front, back = [Polygon(loops[0]).buffer(0) for loops in faces]
    footprint = unary_union([Polygon(loops[0], loops[1:]).buffer(0) for loops in faces])
    if footprint.geom_type != "Polygon" or footprint.is_empty or not footprint.is_valid:
        return None
    # Footprint is for the preview and nesting bounds. Export retains the actual
    # projected cutting strokes, including close outlines on tapered sides.
    loops = [[[x, y] for x, y in ring.coords[:-1]] for ring in [footprint.exterior, *footprint.interiors]]
    # Crossing face outlines do not describe nested cutting contours. Their
    # orthographic silhouette preserves the side-view boundary and through
    # openings without creating slivers where the two outlines intersect.
    difference = front.symmetric_difference(back)
    loses_extents = not difference.is_empty and any(
        abs(a - b) > TOLERANCE for a, b in zip(difference.bounds, front.union(back).bounds)
    )
    if loses_extents or not (front.buffer(TOLERANCE).covers(back) or back.buffer(TOLERANCE).covers(front)):
        x0, y0, x1, y1 = footprint.bounds
        loops = [[[x - x0, y - y0] for x, y in ring] for ring in loops]
        return {
            "loops": loops,
            "cutLines": loops,
            "width": x1 - x0,
            "height": y1 - y0,
            "tolerance": TOLERANCE,
            "method": "side-view",
            "projection": "silhouette",
        }
    cut_lines = []
    seen = set()
    strokes = []
    for ring in [loop for face_loops in faces for loop in face_loops]:
        points = [tuple(p) for p in ring]
        forward = points[points.index(min(points)) :] + points[: points.index(min(points))]
        reverse = list(reversed(points))
        index = reverse.index(min(reverse))
        reverse = reverse[index:] + reverse[:index]
        key = tuple(min(forward, reverse))
        stroke = LineString(ring + [ring[0]])
        # Coincident faces can sample the same curve at different vertices.
        # Remove only strokes equivalent within our curve sampling tolerance;
        # visibly separated tapered edges remain for downstream line welding.
        if key not in seen and not any(stroke.hausdorff_distance(other) <= TOLERANCE for other in strokes):
            seen.add(key)
            cut_lines.append(ring)
            strokes.append(stroke)
    if len(cut_lines) == len(faces[0]):
        footprint = Polygon(faces[0][0], faces[0][1:]).buffer(0)
        if footprint.geom_type != "Polygon" or footprint.is_empty:
            return None
        loops = [[[x, y] for x, y in ring.coords[:-1]] for ring in [footprint.exterior, *footprint.interiors]]
    x0 = min(x for ring in cut_lines for x, y in ring)
    y0 = min(y for ring in cut_lines for x, y in ring)
    cut_lines = [[[round(x - x0, 6), round(y - y0, 6)] for x, y in ring] for ring in cut_lines]
    loops = [[[x - x0, y - y0] for x, y in ring] for ring in loops]
    width = max(x for ring in cut_lines for x, y in ring)
    height = max(y for ring in cut_lines for x, y in ring)
    return {
        "loops": loops,
        "cutLines": cut_lines,
        "width": width,
        "height": height,
        "tolerance": TOLERANCE,
        "method": "side-view",
    }


def face_polygon(rings):
    """Keep one contour per CAD wire when sampling creates tiny slivers."""
    contours = []
    for ring in rings:
        original = Polygon(ring)
        polygon = original if original.is_valid else original.buffer(0)
        if polygon.geom_type == "MultiPolygon":
            pieces = sorted(polygon.geoms, key=lambda p: p.area, reverse=True)
            # Only an invalid sampled wire can enter this branch. Real holes
            # arrive as separate wires and are never filtered by their size.
            if sum(piece.area for piece in pieces[1:]) > TOLERANCE**2:
                return None
            polygon = pieces[0]
        if (
            polygon.geom_type != "Polygon"
            or polygon.is_empty
            or polygon.interiors
            or abs(polygon.area - original.area) > TOLERANCE**2
        ):
            return None
        contours.append(polygon.exterior)
    polygon = Polygon(contours[0], contours[1:])
    if polygon.geom_type != "Polygon" or polygon.is_empty or not polygon.is_valid:
        return None
    return polygon


def face_profile(face, plane, method):
    rings = [wire_points(face.outerWire(), plane)] + [wire_points(w, plane) for w in face.innerWires()]
    polygon = face_polygon(rings)
    if polygon is None:
        return None
    x0, y0, x1, y1 = polygon.bounds
    loops = [
        [[x - x0, y - y0] for x, y in ring.coords[:-1]] for ring in [polygon.exterior, *polygon.interiors]
    ]
    return {"loops": loops, "width": x1 - x0, "height": y1 - y0, "tolerance": TOLERANCE, "method": method}


def extract_profile(solid, allow_projection=False):
    """Verify a straight extrusion, optionally offering a warned side projection.

    Uniform profiles require negligible symmetric difference. With projection
    enabled, thin tapered parts can retain both faces' edges for review; blind
    pockets and parts without matching broad faces remain excluded.
    """
    planes = sorted(
        (f for f in solid.Faces() if f.geomType() == "PLANE"), key=lambda f: f.Area(), reverse=True
    )
    if len(planes) < 2:
        return None, None, "No flat cutting face. This part needs manual preparation."
    face = planes[0]
    area = face.Area()
    volume = solid.Volume()
    thickness = volume / area if area > 0 else 0
    if thickness <= 0:
        return None, None, "Invalid solid volume."
    normal = face.normalAt()
    opposite = next(
        (f for f in planes[1:] if f.normalAt().dot(normal) < -0.999999 and f.Area() > area * 0.8), None
    )
    if opposite is not None:
        thickness = abs((opposite.Center() - face.Center()).dot(normal))
    # Choose a stable plane basis by projecting a model axis onto the face.
    ref = cq.Vector(1, 0, 0) if abs(normal.x) < 0.9 else cq.Vector(0, 1, 0)
    xdir = (ref - normal * ref.dot(normal)).normalized()
    plane = cq.Plane(face.Center(), xDir=xdir, normal=normal)
    projection_candidate = (
        allow_projection
        and opposite is not None
        and len(opposite.innerWires()) == len(face.innerWires())
        and abs(volume - area * thickness) <= volume * 0.1
    )
    if projection_candidate:
        # An intermediate parallel face is a pocket floor or a thickness step,
        # rather than the sloping side of a tapered sheet part.
        projection_candidate = not any(
            abs(f.normalAt().dot(normal)) > 0.999999
            and 1e-5 < -(f.Center() - face.Center()).dot(normal) < thickness - 1e-5
            for f in planes[1:]
        )
    try:
        loops = [wire_points(face.outerWire(), plane)] + [wire_points(w, plane) for w in face.innerWires()]
        minx = min(p[0] for loop in loops for p in loop)
        miny = min(p[1] for loop in loops for p in loop)
        loops = [[[round(x - minx, 6), round(y - miny, 6)] for x, y in loop] for loop in loops]
        polygon = Polygon(loops[0], loops[1:])
        if not polygon.is_valid:
            repaired = polygon.buffer(0)
            if (
                repaired.geom_type == "Polygon"
                and repaired.is_valid
                and len(repaired.interiors) == len(polygon.interiors)
                and abs(repaired.area - polygon.area) <= max(1e-6, polygon.area * 1e-8)
                and polygon.hausdorff_distance(repaired) <= TOLERANCE
            ):
                polygon = repaired
                loops = [
                    [[x, y] for x, y in ring.coords[:-1]] for ring in [polygon.exterior, *polygon.interiors]
                ]
        if (not polygon.is_valid or polygon.area <= 0) and not projection_candidate:
            return None, None, "Profile has overlapping or invalid contours; review in CAD."
        _, _, width, height = polygon.bounds
        # Reject rods/blocks rather than pretending that every extrusion is sheet stock.
        if thickness > min(width, height) * 0.5 + TOLERANCE:
            return (
                None,
                round(thickness, 4),
                "Thickness is large relative to the profile. Review as a non-sheet part.",
            )
        profile = {"loops": loops, "width": width, "height": height, "tolerance": TOLERANCE}
        nonuniform = not polygon.is_valid or (
            opposite is not None and abs(opposite.Area() - area) > max(1e-5, area * 1e-6)
        )
        if not nonuniform:
            try:
                prism = cq.Solid.extrudeLinear(face.outerWire(), face.innerWires(), normal * (-thickness))
                difference = sum(
                    sum(s.Volume() for s in result.Solids())
                    for result in (solid.cut(prism), prism.cut(solid))
                )
                nonuniform = difference > max(1e-5, volume * 1e-6)
            except Exception:
                nonuniform = True
        if nonuniform:
            # A side view is a deliberate approximation for thin lofted ribs.
            # Keep pockets and missing-through-hole geometry out of this path.
            projected = side_view_profile(face, opposite, plane) if projection_candidate else None
            if projected is None:
                return (
                    None,
                    round(thickness, 4),
                    "Not a uniform flat extrusion: taper, pocket, bevel or bend detected.",
                )
            larger = face_profile(face, plane, "larger-face")
            smaller = face_profile(opposite, plane, "smaller-face")
            if larger and smaller:
                projected = {
                    **projected,
                    "choices": {"larger": larger, "smaller": smaller, "side": projected},
                }
            warning = "The two faces have different outlines. Check the cutting profile before marking this part ready to cut."
            return projected, round(thickness, 4), warning
        return profile, round(thickness, 4), None
    except Exception as exc:
        return None, None, f"Could not verify a cutting profile: {exc}"


def part_from_solid(solid, name, path, index, profile_solid=None, profile_cache=None):
    # Seed the same CAD triangulation used by saved non-cuttable body identities.
    # Display faces are generated separately and must not change those identities.
    solid.mesh(0.15, 0.15)
    vertices, triangles = display_tessellation(solid)
    local = profile_solid if profile_solid is not None else solid
    if profile_cache is None:
        profile, thickness, issue = extract_profile(local, allow_projection=True)
    else:
        if local not in profile_cache:
            profile_cache[local] = extract_profile(local, allow_projection=True)
        profile, thickness, issue = profile_cache[local]
    if profile:
        profile = dict(profile)
    choices = profile.pop("choices", None) if profile else None
    part = dict(
        id=hashlib.sha256(f"{path}:{index}".encode()).hexdigest()[:16],
        name=name,
        sourceName=name,
        assemblyPath=path,
        material="",
        thickness=thickness,
        quantity=1,
        cut=0,
        revision="",
        grain="parallel",
        grainAngle=0,
        included=profile is not None,
        reviewed=False,
        notes="",
        profile=profile,
        issue=issue,
        mesh={
            "vertices": [round(c, 5) for v in vertices for c in v.toTuple()],
            "indices": [i for t in triangles for i in t],
        },
    )
    if choices:
        part["profileOptions"] = choices
    if profile is None:
        local = profile_solid if profile_solid is not None else solid
        local_vertices, local_triangles = local.tessellate(0.15, 0.15)
        center = local.Center()
        points = [tuple(round(c, 4) for c in (v - center).toTuple()) for v in local_vertices]
        faces = sorted(tuple(sorted(points[i] for i in triangle)) for triangle in local_triangles)
        part["geometryKey"] = hashlib.sha256(json.dumps(faces).encode()).hexdigest()
    return part


def import_step(filename, report=None):
    path = Path(filename)
    if path.suffix.lower() not in (".step", ".stp"):
        raise ValueError(
            "Native SolidWorks files require preparation first. Choose a STEP file (.step or .stp)."
        )
    parts = []
    profile_cache = {}
    bodies = []
    if report:
        report("Reading STEP geometry from " + path.name)
    for shape, name, occurrence_path, location in step_occurrences(path):
        solids = shape.Solids()
        for i, solid in enumerate(solids):
            if len(bodies) >= MAX_SOLIDS:
                raise ValueError(
                    f"CutPilot can import up to {MAX_SOLIDS} solids at a time. Try opening a smaller subassembly."
                )
            label = name
            if len(solids) > 1:
                label = f"{label} · body {i + 1}"
            # Meshes need assembly placement; cutting profiles use the part's own
            # frame. Rotating coincident B-rep faces into assembly coordinates can
            # make the profile verification booleans extremely expensive.
            bodies.append((solid, label, occurrence_path, location))
    for index, (solid, label, occurrence_path, location) in enumerate(bodies):
        if report:
            report("Checking " + label, index, len(bodies))
        parts.append(
            part_from_solid(solid.moved(location), label, occurrence_path, index, solid, profile_cache)
        )
    if report:
        report("Grouping identical parts")
    if not parts:
        raise ValueError(
            "No solid bodies were found. Export STEP as solids with assembly structure preserved."
        )
    return merge_identical(
        {
            "version": 1,
            "displayMeshVersion": DISPLAY_MESH_VERSION,
            "name": path.stem,
            "source": path.name,
            "importedAt": datetime.now(timezone.utc).isoformat(),
            "parts": parts,
        }
    )
