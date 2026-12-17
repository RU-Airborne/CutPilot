import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cadquery as cq

from backend.native import align_team_ids, digest, import_native, source_fingerprint, transform_mesh
from backend.worker import execute


class NativeImportTests(unittest.TestCase):
    def test_team_export_requires_unique_body_revision_and_verified_placements(self):
        local = dict(id="local", git=dict(key="rib", geometry="a"), revision="v1",
                     instances=[dict(id="original", assemblyPath="Wing/Rib-1")])
        placement = digest(["rib", "Wing/Rib-1", "b", 0])[:32]
        row = dict(key="rib", revision="v1", geometry="b", placements=[placement])
        for invalid in [[dict(row, revision="v2")], [dict(row, placements=["unknown"])],
                        [row, dict(row, geometry="c")]]:
            part = copy.deepcopy(local)
            align_team_ids([part], invalid, "Team/Plane")
            self.assertEqual(part, local)
        align_team_ids([local], [row], "Team/Plane")
        self.assertEqual(local["instances"][0]["id"], placement)
        self.assertEqual(local["id"], digest(["team/plane", "rib", "b"])[:32])

    def test_single_part_as_root_model(self):
        with tempfile.TemporaryDirectory() as directory:
            step = Path(directory) / "rib.step"
            cq.exporters.export(cq.Workplane("XY").box(40, 10, 3), str(step))
            path = "Tail/Rib.SLDPRT"
            source = dict(
                repository="team/plane", branch="main", assembly=path, commit="a" * 40, files={path: "b" * 40}
            )
            key = path + "\nDefault"
            definition = dict(
                key=key, path=path, configuration="Default", dependencies=[path], step=str(step)
            )
            occurrence = dict(key=key, name="Rib", frame=[[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]])
            manifest = dict(
                configuration="Default",
                assemblyFiles=[path],
                subassemblies=[],
                definitions=[definition],
                occurrences=[occurrence],
            )
            project = import_native(manifest, source)
            self.assertEqual(project["gitSource"]["assembly"], path)
            self.assertEqual(project["name"], "Rib")
            self.assertEqual(len(project["parts"]), 1)
            part = project["parts"][0]
            self.assertEqual(part["quantity"], 1)
            self.assertEqual(part["git"]["key"], key)
            self.assertTrue(part["profile"]["loops"])

    def test_native_occurrences_keep_identity_and_revision(self):
        with tempfile.TemporaryDirectory() as directory:
            step = Path(directory) / "rib.step"
            cq.exporters.export(cq.Workplane("XY").box(40, 10, 3), str(step))
            source = {
                "repository": "team/plane",
                "branch": "main",
                "assembly": "plane.sldasm",
                "commit": "a" * 40,
                "checkedAt": "2026-12-01T12:00:00Z",
                "files": {"plane.sldasm": "a" * 40, "Wing/Rib.sldprt": "b" * 40, "Brace.sldprt": "c" * 40},
            }
            definition = {
                "key": "Wing/Rib.sldprt\nDefault",
                "path": "Wing/rib.sldprt",
                "configuration": "Default",
                "dependencies": ["Wing/rib.sldprt"],
                "step": str(step),
            }
            identity = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]
            frame = [[100, 20, 0], [0, 1, 0], [-1, 0, 0], [0, 0, 1]]
            manifest = {
                "configuration": "Default",
                "assemblyFiles": list(source["files"]),
                "definitions": [definition],
                "occurrences": [
                    {"key": definition["key"], "name": "Plane/rib-1", "frame": identity},
                    {"key": definition["key"], "name": "Plane/rib-2", "frame": frame},
                ],
            }
            source["files"]["Wing/Wing.SLDASM"] = "d" * 40
            manifest["assemblyFiles"].append("Wing/Wing.SLDASM")
            manifest["subassemblies"] = [
                {"path": "Wing/wing.SLDASM", "configuration": "Left", "name": "Plane"}
            ]
            cache = Path(directory) / "profiles"
            manifest["profileCache"] = str(cache)
            project = import_native(manifest, source)
            part = project["parts"][0]
            self.assertEqual(
                project["gitSource"]["subassemblies"],
                [{"path": "Wing/Wing.SLDASM", "configuration": "Left", "name": "Plane"}],
            )
            self.assertEqual(part["quantity"], 2)
            self.assertEqual(part["git"]["path"], "Wing/Rib.sldprt")
            self.assertEqual(len(part["instances"]), 2)
            self.assertTrue(all("sheetBasis" in i for i in part["instances"]))
            self.assertAlmostEqual(
                sum(part["instances"][1]["mesh"]["vertices"][::3])
                / len(part["instances"][1]["mesh"]["vertices"][::3]),
                100,
            )
            moved = copy.deepcopy(manifest)
            moved["occurrences"][0]["frame"][0][0] = 25
            with patch(
                "backend.native.cq.importers.importStep", side_effect=AssertionError("Unexpected STEP import")
            ):
                cached = import_native(moved, source)["parts"][0]
            self.assertEqual(cached["git"]["geometry"], part["git"]["geometry"])
            self.assertAlmostEqual(cached["mesh"]["vertices"][0] - part["mesh"]["vertices"][0], 25)
            # A damaged entry must regenerate even when the STEP is unchanged.
            next(cache.glob("*.json")).write_text("broken")
            changed = {
                **source,
                "commit": "d" * 40,
                "files": {**source["files"], "Wing/Rib.sldprt": "d" * 40},
            }
            updated = import_native(manifest, changed)["parts"][0]
            self.assertEqual(updated["id"], part["id"])
            self.assertNotEqual(updated["revision"], part["revision"])
            # Identical parts in two independent native files are not merged.
            brace = {
                **definition,
                "key": "Brace.sldprt\nDefault",
                "path": "Brace.sldprt",
                "dependencies": ["Brace.sldprt"],
            }
            manifest["definitions"].append(brace)
            manifest["occurrences"].append({"key": brace["key"], "name": "Plane/brace-1", "frame": identity})
            independent = import_native(manifest, source)
            self.assertEqual(len(independent["parts"]), 2)
            self.assertEqual(len(execute({"action": "prepare-project", "project": independent})["parts"]), 2)

            brace["step"] = str(Path(directory) / "missing.step")
            partial = import_native(manifest, source)
            self.assertTrue(partial["partialImport"])
            self.assertEqual(len(partial["parts"]), 1)
            self.assertIn("Brace.sldprt", partial["sourceWarnings"][0])
            self.assertEqual(partial["parts"][0]["quantity"], 2)

    def test_virtual_parts_share_owner_revision_but_keep_distinct_identities(self):
        with tempfile.TemporaryDirectory() as directory:
            step = Path(directory) / "embedded.step"
            cq.exporters.export(cq.Workplane("XY").box(40, 10, 3), str(step))
            owner = "Wing.sldasm"
            source = {
                "repository": "team/plane",
                "commit": "a" * 40,
                "assembly": owner,
                "files": {owner: "b" * 40},
            }
            definitions = [
                dict(
                    key=name,
                    embeddedTitle=name,
                    path=owner,
                    configuration="Default",
                    dependencies=[owner],
                    step=str(step),
                )
                for name in ("Rib^Wing", "Brace^Wing")
            ]
            frame = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]
            manifest = dict(
                configuration="Default",
                assemblyFiles=[owner],
                definitions=definitions,
                occurrences=[dict(key=d["key"], name=d["key"], frame=frame) for d in definitions],
            )
            parts = import_native(manifest, source)["parts"]
            self.assertEqual(len({p["id"] for p in parts}), 2)
            self.assertTrue(all(p["git"]["files"] == [owner] for p in parts))

    def test_transform_mirrors_winding_and_rejects_scaled_stock(self):
        mesh = {"vertices": [0, 0, 0, 1, 0, 0, 0, 1, 0], "indices": [0, 1, 2]}
        transformed = transform_mesh(mesh, [[10, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1]])
        self.assertEqual(transformed["indices"], [0, 2, 1])
        self.assertEqual(transformed["vertices"][:6], [10, 0, 0, 9, 0, 0])
        with self.assertRaisesRegex(ValueError, "Scaled"):
            transform_mesh(mesh, [[0, 0, 0], [2, 0, 0], [0, 1, 0], [0, 0, 1]])

    def test_dependency_change_affects_only_dependent_revision(self):
        files = {"part": "a", "external": "b", "other": "c"}
        old = source_fingerprint("team/plane", "key", ["part", "external"], files)
        self.assertEqual(
            old, source_fingerprint("team/plane", "key", ["external", "part"], {**files, "other": "d"})
        )
        self.assertNotEqual(
            old, source_fingerprint("team/plane", "key", ["part", "external"], {**files, "external": "d"})
        )
        with self.assertRaisesRegex(ValueError, "missing"):
            source_fingerprint("team/plane", "key", ["absent"], files)

    def test_stale_profile_cannot_be_exported(self):
        with tempfile.TemporaryDirectory() as directory:
            from backend.engine import import_step

            step = Path(directory) / "test.step"
            cq.exporters.export(cq.Workplane("XY").box(40, 10, 3), str(step))
            project = import_step(step)
            part = project["parts"][0]
            part.update(material="Balsa", reviewed=True, sourceStale=True)
            with self.assertRaises(ValueError):
                execute(
                    {
                        "action": "export-one",
                        "project": project,
                        "partId": part["id"],
                        "path": str(Path(directory) / "wrong.pdf"),
                    }
                )
            part["sourceStale"] = False
            project["gitSource"] = {"commit": "a" * 40, "preparedCommit": "b" * 40}
            with self.assertRaisesRegex(ValueError, "Refresh this assembly"):
                execute(
                    {
                        "action": "export-one",
                        "project": project,
                        "partId": part["id"],
                        "path": str(Path(directory) / "old-assembly.pdf"),
                    }
                )
