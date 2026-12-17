"""Import SolidWorks component exports with explicit, revision-aware provenance."""

import hashlib
import json
import math
import sys
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from tempfile import NamedTemporaryFile
from urllib.parse import quote

import cadquery as cq

from backend.engine import MAX_SOLIDS, part_from_solid
from backend.grain import prepare_sheet_frames
from backend.grouping import merge_identical


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def source_fingerprint(repository, key, dependencies, files):
    if not dependencies or any(path not in files for path in dependencies):
        raise ValueError("A SolidWorks dependency is missing from the GitHub snapshot.")
    return digest([repository.lower(), key, [[path, files[path]] for path in sorted(set(dependencies))]])


def transform_mesh(mesh, frame):
    if len(frame) != 4 or any(len(v) != 3 or not all(math.isfinite(x) for x in v) for v in frame):
        raise ValueError("Invalid component transform.")
    origin, x, y, z = frame
    # Mirrored occurrences are allowed, but scale/shear is not a stock thickness.
    for axis in (x, y, z):
        if abs(sum(v * v for v in axis) - 1) > 1e-5:
            raise ValueError("Scaled SolidWorks components must be exported as STEP.")
    for a, b in ((x, y), (x, z), (y, z)):
        if abs(sum(v * w for v, w in zip(a, b))) > 1e-5:
            raise ValueError("Invalid component axes.")
    values = mesh["vertices"]
    vertices = [
        round(origin[j] + values[i] * x[j] + values[i + 1] * y[j] + values[i + 2] * z[j], 5)
        for i in range(0, len(values), 3)
        for j in range(3)
    ]
    indices = list(mesh["indices"])
    determinant = (
        x[0] * (y[1] * z[2] - y[2] * z[1])
        - y[0] * (x[1] * z[2] - x[2] * z[1])
        + z[0] * (x[1] * y[2] - x[2] * y[1])
    )
    if determinant < 0:
        indices = [v for i in range(0, len(indices), 3) for v in (indices[i], indices[i + 2], indices[i + 1])]
    return {"vertices": vertices, "indices": indices}


def local_profiles(definition, path, title, key, cache):
    # Cache only part-local geometry. Placements, counts and revision metadata
    # always come from the newly resolved assembly, never from the cache.
    target = None
    if cache:
        try:
            with open(definition["step"], "rb") as stream:
                fingerprint = hashlib.file_digest(stream, "sha256").hexdigest()
            target = Path(cache) / (digest(["profile-v1", key, fingerprint]) + ".json")
            record = json.loads(target.read_text(encoding="utf8"))
            if record["checksum"] == digest(record["parts"]):
                return record["parts"]
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            pass
    solids = cq.importers.importStep(definition["step"]).solids().vals()
    if not solids:
        raise ValueError(f"{path} contains no solid bodies.")
    local = []
    for index, solid in enumerate(solids):
        part = part_from_solid(solid, PurePosixPath(title or path).stem, path, index)
        # Restrict merging to one native source/configuration; identical
        # outlines in unrelated files must retain separate revision histories.
        part["nativeKey"] = key
        local.append(part)
    grouped = merge_identical({"parts": local})["parts"]
    if target:
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile("w", dir=target.parent, delete=False, encoding="utf8") as temp:
                json.dump({"checksum": digest(grouped), "parts": grouped}, temp)
            Path(temp.name).replace(target)
        except OSError:
            pass
    return grouped


def align_team_ids(parts, rows, repository):
    """Resolve platform-dependent tessellation hashes only on the verified shared export."""
    for key in {part["git"]["key"] for part in parts}:
        local = [p for p in parts if p["git"]["key"] == key]
        remote = [r for r in rows if r["key"] == key]
        known = {p["git"]["geometry"] for p in local}
        shared = {r["geometry"] for r in remote}
        # Match all exact bodies first. Never infer which of two unmatched ribs is which.
        if len(known - shared) != 1 or len(shared - known) != 1:
            continue
        unmatched = [p for p in local if p["git"]["geometry"] not in shared]
        if len(unmatched) != 1:
            continue
        part = unmatched[0]
        geometry = next(iter(shared - known))
        matching = [r for r in remote if r["geometry"] == geometry]
        if any(r["revision"] != part["revision"] for r in matching):
            continue
        # Recreate the original occurrence IDs from this export's actual paths and body indices.
        indices = {}
        ids = []
        for instance in part["instances"]:
            path = instance["assemblyPath"]
            index = indices.get(path, 0)
            indices[path] = index + 1
            ids.append(digest([key, path, geometry, index])[:32])
        if sorted(ids) != sorted(i for r in matching for i in r["placements"]):
            continue
        part["git"]["geometry"] = geometry
        part["id"] = digest([repository.lower(), key, geometry])[:32]
        for instance, identity in zip(part["instances"], ids):
            instance["id"] = identity


def import_native(manifest, source):
    definitions = manifest["definitions"]
    occurrences = manifest["occurrences"]
    if not definitions or not occurrences or len(occurrences) > 1000:
        raise ValueError("No supported SolidWorks components, or too many occurrences.")
    parts = []
    canonical = {p.casefold(): p for p in source["files"]}

    def canonical_path(path):
        if path.casefold() not in canonical:
            raise ValueError("A SolidWorks dependency is missing from the GitHub snapshot: " + path)
        return canonical[path.casefold()]

    warnings = list(manifest.get("warnings", []))
    partial = bool(manifest.get("partialImport"))

    def import_definition(definition, completed):
        result = []
        path = canonical_path(definition["path"])
        key = path + "\n" + definition["configuration"]
        title = definition.get("embeddedTitle")
        print(
            json.dumps(
                dict(
                    message="Generating cut profiles and meshes for " + (title or PurePosixPath(path).name),
                    completed=completed,
                    total=len(definitions),
                )
            ),
            file=sys.stderr,
            flush=True,
        )
        if title:
            key += "\n" + title
        dependencies = [canonical_path(p) for p in definition["dependencies"]]
        placements = [p for p in occurrences if p["key"] == definition["key"]]
        if not placements:
            return []
        grouped = local_profiles(definition, path, title, key, manifest.get("profileCache"))
        for part in grouped:
            geometry = digest(
                [part.get("profile"), part.get("profileOptions"), part["thickness"], part.get("geometryKey")]
            )
            part_id = digest([source["repository"].lower(), key, geometry])[:32]
            fingerprint = source_fingerprint(source["repository"], key, dependencies, source["files"])
            body_meshes = [p["mesh"] for p in part.get("instances", [])] or [part["mesh"]]
            instances = []
            for placement in placements:
                for body_index, mesh in enumerate(body_meshes):
                    instance_id = digest([key, placement["name"], geometry, body_index])[:32]
                    instances.append(
                        {
                            "id": instance_id,
                            "assemblyPath": placement["name"],
                            "mesh": transform_mesh(mesh, placement["frame"]),
                        }
                    )
            part.update(
                id=part_id,
                instances=instances,
                mesh=instances[0]["mesh"],
                quantity=len(instances),
                assemblyPath=path,
                cadFile=PurePosixPath(path).name,
                cadUrl="https://github.com/"
                + source["repository"]
                + "/blob/"
                + source["commit"]
                + "/"
                + "/".join(quote(s, safe="") for s in path.split("/")),
                revision=fingerprint,
                git={
                    "key": key,
                    "path": path,
                    "configuration": definition["configuration"],
                    "files": sorted(set(dependencies)),
                    "fingerprint": fingerprint,
                    "geometry": geometry,
                },
            )
            part.pop("nativeKey", None)
            result.append(part)
        return result

    for completed, definition in enumerate(definitions):
        try:
            parts.extend(import_definition(definition, completed))
        except MemoryError:
            raise
        except Exception as exc:
            partial = True
            warnings.append(f"Skipped {definition.get('path', 'component')}: {exc}")
        if sum(len(p["instances"]) for p in parts) > MAX_SOLIDS:
            raise ValueError(f"This import exceeds {MAX_SOLIDS} solid occurrences.")
    if not parts:
        raise ValueError("No usable solid parts. " + " ".join(warnings[:3]))
    if manifest.get("teamParts") and not partial:
        align_team_ids(parts, manifest["teamParts"], source["repository"])
    git_source = {
        **source,
        "configuration": manifest["configuration"],
        "assemblyFiles": [canonical_path(p) for p in manifest["assemblyFiles"]],
        "preparedCommit": source["commit"],
        "autoUpdate": True,
    }
    if "subassemblies" in manifest:
        git_source["subassemblies"] = [
            {"path": canonical_path(a["path"]), "name": a["name"], "configuration": a["configuration"]}
            for a in manifest["subassemblies"]
        ]
    else:
        git_source.pop("subassemblies", None)
    from backend.mesh import DISPLAY_MESH_VERSION

    project = {
        "version": 1,
        "displayMeshVersion": DISPLAY_MESH_VERSION,
        "name": PurePosixPath(source["assembly"]).stem,
        "source": source["repository"] + " / " + source["assembly"],
        "importedAt": datetime.now(timezone.utc).isoformat(),
        "parts": parts,
        "gitSource": git_source,
        "sourceWarnings": warnings[:1000],
        "partialImport": partial,
        "exportBlocked": bool(manifest.get("exportBlocked")),
    }
    print(json.dumps(dict(message="Finalizing sheet orientations")), file=sys.stderr, flush=True)
    return prepare_sheet_frames(project)
