"""Combine identical cutting definitions while retaining every assembly placement."""

from __future__ import annotations

import copy
import math
import re
from collections import defaultdict

import numpy as np
from shapely import affinity
from shapely.geometry import MultiLineString, Polygon

MATCH_TOLERANCE = 0.02  # mm: two independently sampled curves can each deviate by .01


def source_name(name):
    return re.sub(r" · body \d+$", "", name)


def orientations(polygon):
    # GEOS can leave floating-point flags set even for a valid rectangle.
    with np.errstate(divide="ignore", invalid="ignore"):
        rectangle = list(polygon.minimum_rotated_rectangle.exterior.coords)
    dx, dy = rectangle[1][0] - rectangle[0][0], rectangle[1][1] - rectangle[0][1]
    angle = math.degrees(math.atan2(dy, dx))
    center = polygon.convex_hull.centroid
    centered = affinity.translate(polygon, -center.x, -center.y)
    for flip in (1, -1):
        reflected = affinity.scale(centered, xfact=flip, origin=(0, 0))
        for turn in (0, 90, 180, 270):
            yield affinity.rotate(reflected, -angle * flip + turn, origin=(0, 0))


def same_profile(a, b):
    if a.geom_type == "Polygon" and b.geom_type == "Polygon" and len(a.interiors) != len(b.interiors):
        return False
    for candidate in orientations(b):
        if a.hausdorff_distance(candidate) <= MATCH_TOLERANCE and a.symmetric_difference(
            candidate
        ).area <= MATCH_TOLERANCE * min(a.length, candidate.length):
            return True
    return False


def instances(part):
    return part.get("instances") or [
        {"id": part["id"], "assemblyPath": part["assemblyPath"], "mesh": part["mesh"]}
    ]


def cutting_geometry(profile, polygon):
    if profile and profile.get("cutLines"):
        # PDF paths close the last edge implicitly. Include that edge in shape
        # matching so a different starting vertex cannot change the result.
        return MultiLineString([ring + [ring[0]] for ring in profile["cutLines"]])
    return polygon


def profile_options_match(a, b):
    first = a.get("profileOptions")
    second = b.get("profileOptions")
    if bool(first) != bool(second):
        return False
    if not first:
        return True
    for key in ("larger", "smaller", "side"):
        x, y = first[key], second[key]
        xshape = cutting_geometry(x, Polygon(x["loops"][0], x["loops"][1:]))
        yshape = cutting_geometry(y, Polygon(y["loops"][0], y["loops"][1:]))
        if not same_profile(next(orientations(xshape)), yshape):
            return False
    return True


def merge_identical(project):
    # Existing linked IDs identify the shared cutting log. Never silently
    # re-key a live team tracker or its pending updates during an upgrade.
    if (
        project.get("googleSheet")
        or project.get("cutEvents")
        or project.get("pendingCuts")
        or project.get("gitSource")
        or any(p.get("customLabel") for p in project.get("parts", []))
    ):
        return project
    result = {**project, "parts": []}
    buckets = defaultdict(list)
    for original in project.get("parts", []):
        part = copy.copy(original)
        profile = part.get("profile")
        polygon = Polygon(profile["loops"][0], profile["loops"][1:]) if profile else None
        if polygon is not None and not polygon.is_valid:
            polygon = None
        metadata = tuple(
            part.get(key)
            for key in (
                "nativeKey",
                "material",
                "stockThickness",
                "revision",
                "grain",
                "grainAngle",
                "included",
                "pdfUrl",
                "notes",
                "issue",
                "allocationId",
                "spareOverride",
                "subsystem",
                "cadFile",
                "cadUrl",
                "cutDate",
            )
        )
        thickness = round(part["thickness"], 4) if part.get("thickness") is not None else None
        if polygon is not None:
            # The bucket only reduces comparisons; full contour comparison
            # below prevents grouping different ribs with similar dimensions.
            key = ("profile", thickness, len(polygon.interiors), metadata)
        else:
            key = ("solid", part.get("geometryKey") or part["id"], metadata)
        match = None
        for target, reference in buckets[key]:
            if (
                target["quantity"] + part["quantity"] + target.get("spare", 0) + part.get("spare", 0) > 100000
                or target["cut"] + part["cut"] > 100000
            ):
                continue
            comparison = cutting_geometry(profile, polygon)
            if (polygon is None or same_profile(reference, comparison)) and profile_options_match(
                target, part
            ):
                match = target
                break
        if match is None:
            part["sourceNames"] = list(
                dict.fromkeys(
                    part.get("sourceNames", []) + [part["sourceName"], source_name(part["sourceName"])]
                )
            )
            part["name"] = source_name(part["name"])
            part["sourceName"] = source_name(part["sourceName"])
            result["parts"].append(part)
            comparison = cutting_geometry(profile, polygon)
            reference = next(orientations(comparison)) if polygon is not None else None
            buckets[key].append((part, reference))
        else:
            match["instances"] = instances(match) + instances(part)
            match["quantity"] += part["quantity"]
            match["cut"] += part["cut"]
            if "spare" in match or "spare" in part:
                match["spare"] = match.get("spare", 0) + part.get("spare", 0)
            match["reviewed"] = match["reviewed"] and part["reviewed"]
            match["sourceNames"] = list(
                dict.fromkeys(
                    match["sourceNames"]
                    + part.get("sourceNames", [])
                    + [part["sourceName"], source_name(part["sourceName"])]
                )
            )
    names = defaultdict(list)
    for part in result["parts"]:
        names[part["name"]].append(part)
        if part.get("instances"):
            paths = [p["assemblyPath"].split("/")[:-1] for p in part["instances"]]
            common = []
            for segments in zip(*paths):
                if len(set(segments)) != 1:
                    break
                common.append(segments[0])
            part["assemblyPath"] = "/".join(common + [part["sourceName"]])
    for name, variants in names.items():
        if len(variants) > 1:
            for index, part in enumerate(variants, 1):
                part["name"] = f"{name} · {index}"
    return result
