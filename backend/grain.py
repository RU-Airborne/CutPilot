"""Locate a cut profile's axes in each assembly mesh, including older projects."""

from __future__ import annotations

import hashlib
import json
import math

import numpy as np
from shapely import affinity
from shapely.geometry import Polygon
from shapely.ops import unary_union


def rectangle_angle(polygon):
    with np.errstate(divide="ignore", invalid="ignore"):
        corners = list(polygon.minimum_rotated_rectangle.exterior.coords)
    return math.atan2(corners[1][1] - corners[0][1], corners[1][0] - corners[0][0])


def mesh_sheet_basis(mesh, profile):
    """Register the actual profile (including holes) to the sheet's silhouette.

    A bounding box alone cannot tell a rotated or mirrored rib's grain axis.
    Keep only a match within the mesh's tessellation tolerance.
    """
    vertices = np.asarray(mesh["vertices"], dtype=float).reshape(-1, 3)
    triangles = vertices[np.asarray(mesh["indices"], dtype=int).reshape(-1, 3)]
    if len(triangles) == 0:
        return None
    crosses = np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])
    areas = np.linalg.norm(crosses, axis=1)
    valid = areas > 1e-8
    if not valid.any():
        return None
    normals = crosses[valid] / areas[valid, None]
    signs = np.sign(normals[np.arange(len(normals)), np.abs(normals).argmax(axis=1)])
    normals *= signs[:, None]
    _, groups = np.unique(np.round(normals, 3), axis=0, return_inverse=True)
    group = np.bincount(groups, weights=areas[valid]).argmax()
    normal = np.average(normals[groups == group], axis=0, weights=areas[valid][groups == group])
    normal /= np.linalg.norm(normal)
    ref = np.array([1.0, 0.0, 0.0]) if abs(normal[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    x = ref - normal * np.dot(ref, normal)
    x /= np.linalg.norm(x)
    y = np.cross(normal, x)
    basis = np.column_stack((x, y))
    projected = (triangles - vertices.mean(axis=0)) @ basis
    polygons = [
        Polygon(points)
        for points in projected
        if abs(np.linalg.det(np.array([points[1] - points[0], points[2] - points[0]]))) > 1e-8
    ]
    if not polygons:
        return None
    footprint = unary_union(polygons).buffer(0.0001).buffer(-0.0001)
    if footprint.geom_type != "Polygon" or footprint.is_empty:
        return None
    source = Polygon(profile["loops"][0], profile["loops"][1:])
    if not source.is_valid:
        source = source.buffer(0)
    if source.geom_type != "Polygon" or source.is_empty:
        return None
    a = source.convex_hull.centroid
    b = footprint.convex_hull.centroid
    source = affinity.translate(source, -a.x, -a.y)
    target = affinity.translate(footprint, -b.x, -b.y)
    source_angle = rectangle_angle(source)
    target_angle = rectangle_angle(target)

    def evaluate(flip, angle):
        c, s = math.cos(angle), math.sin(angle)
        matrix = np.array([[c * flip, -s], [s * flip, c]])
        candidate = affinity.affine_transform(source, [*matrix[0], *matrix[1], 0, 0])
        error = candidate.hausdorff_distance(target) + candidate.symmetric_difference(target).area / max(
            target.length, 1
        )
        return error, matrix

    best = None
    score = float("inf")
    best_angle = 0
    best_flip = 1
    for flip in (1, -1):
        for turn in (0, math.pi / 2, math.pi, 3 * math.pi / 2):
            angle = target_angle - source_angle * flip + turn
            error, matrix = evaluate(flip, angle)
            if error < score:
                score = error
                best = matrix
                best_angle = angle
                best_flip = flip
    if score > 0.1:
        # Curved-edge tessellation can tilt the minimum rectangle. Refine its
        # angle against the full contour instead of treating that box as CAD.
        initial = best_angle
        step = math.pi / 180
        for delta in range(-6, 7):
            angle = initial + delta * step
            error, matrix = evaluate(best_flip, angle)
            if error < score:
                score = error
                best = matrix
                best_angle = angle
        low, high = best_angle - step, best_angle + step
        ratio = (math.sqrt(5) - 1) / 2
        left = high - ratio * (high - low)
        right = low + ratio * (high - low)
        le, lm = evaluate(best_flip, left)
        re, rm = evaluate(best_flip, right)
        for _ in range(20):
            if le < re:
                high, right, re, rm = right, left, le, lm
                left = high - ratio * (high - low)
                le, lm = evaluate(best_flip, left)
            else:
                low, left, le, lm = left, right, re, rm
                right = low + ratio * (high - low)
                re, rm = evaluate(best_flip, right)
        for error, matrix in ((le, lm), (re, rm)):
            if error < score:
                score = error
                best = matrix
    # Display meshes deliberately use much coarser curved edges than the PDF.
    # Scale the registration allowance with that mesh size, never the cut file.
    span = max(source.bounds[2] - source.bounds[0], source.bounds[3] - source.bounds[1])
    if score > max(0.5, span * 0.02):
        return None
    axes = basis @ best
    return {"xAxis": axes[:, 0].tolist(), "yAxis": axes[:, 1].tolist()}


def prepare_sheet_frames(project):
    parts = []
    for original in project.get("parts", []):
        part = dict(original)
        profile = part.get("profileOptions", {}).get("side") or part.get("profile")
        if profile:
            key = hashlib.sha256(json.dumps(profile["loops"], separators=(",", ":")).encode()).hexdigest()[
                :16
            ]

            def prepare(placement):
                placement = dict(placement)
                if placement.get("sheetBasis", {}).get("profileKey") != key:
                    frame = mesh_sheet_basis(placement["mesh"], profile)
                    if frame:
                        placement["sheetBasis"] = {**frame, "profileKey": key}
                    else:
                        placement.pop("sheetBasis", None)
                return placement

            if part.get("instances"):
                part["instances"] = [prepare(i) for i in part["instances"]]
                part["sheetBasis"] = part["instances"][0].get("sheetBasis")
                if not part["sheetBasis"]:
                    part.pop("sheetBasis")
            else:
                part = prepare(part)
        parts.append(part)
    return {**project, "parts": parts}
