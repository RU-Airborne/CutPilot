import unittest

import cadquery as cq
import numpy as np

from backend.mesh import display_tessellation, planar_tessellation


class DisplayMeshTests(unittest.TestCase):
    def test_planar_fallback_preserves_holes_and_outward_normals(self):
        solid = cq.Workplane("YZ").box(180, 25, 3).faces(">X").workplane().slot2D(110, 10).cutThruAll().val()
        for face in sorted(solid.Faces(), key=lambda f: f.Area(), reverse=True)[:2]:
            vertices, triangles = planar_tessellation(face)
            mesh = np.asarray([v.toTuple() for v in vertices])[np.asarray(triangles)]
            crosses = np.cross(mesh[:, 1] - mesh[:, 0], mesh[:, 2] - mesh[:, 0])
            self.assertAlmostEqual(
                float(np.linalg.norm(crosses, axis=1).sum() / 2) / face.Area(), 1, delta=0.005
            )
            self.assertTrue(np.all(crosses @ np.asarray(face.normalAt().toTuple()) > 0))
            centers = mesh.mean(axis=1)
            self.assertFalse(np.any((np.abs(centers[:, 1]) < 45) & (np.abs(centers[:, 2]) < 4)))

    def test_both_caps_and_cutouts_are_present_on_a_thin_rib(self):
        rib = cq.Workplane("XY").box(180, 25, 3).faces(">Z").workplane().slot2D(110, 10).cutThruAll().val()
        vertices, triangles = display_tessellation(rib)
        mesh = np.asarray([v.toTuple() for v in vertices])[np.asarray(triangles)]
        area = np.linalg.norm(np.cross(mesh[:, 1] - mesh[:, 0], mesh[:, 2] - mesh[:, 0]), axis=1) / 2
        self.assertAlmostEqual(float(area.sum()) / rib.Area(), 1, delta=0.005)
        cap_area = next(f.Area() for f in rib.Faces() if abs(f.Center().z - 1.5) < 0.001)
        for height in (-1.5, 1.5):
            cap = np.all(np.abs(mesh[:, :, 2] - height) < 0.0001, axis=1)
            self.assertAlmostEqual(float(area[cap].sum()) / cap_area, 1, delta=0.005)
            # The slot must remain empty, including when its broad face is selected.
            centers = mesh[cap].mean(axis=1)
            self.assertFalse(np.any((np.abs(centers[:, 0]) < 45) & (np.abs(centers[:, 1]) < 4)))

    def test_curved_faces_keep_their_area_and_source_geometry_is_unchanged(self):
        solid = cq.Workplane("XY").circle(18).circle(4).extrude(3).val()
        volume, area = solid.Volume(), solid.Area()
        vertices, triangles = display_tessellation(solid)
        mesh = np.asarray([v.toTuple() for v in vertices])[np.asarray(triangles)]
        meshed_area = (
            np.linalg.norm(np.cross(mesh[:, 1] - mesh[:, 0], mesh[:, 2] - mesh[:, 0]), axis=1).sum() / 2
        )
        self.assertAlmostEqual(float(meshed_area) / area, 1, delta=0.005)
        self.assertEqual(solid.Volume(), volume)
        self.assertEqual(solid.Area(), area)
