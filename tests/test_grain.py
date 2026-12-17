import copy
import unittest

import cadquery as cq
import numpy as np

from backend.grain import mesh_sheet_basis, prepare_sheet_frames


def fixture():
    outline = [(0, 0), (80, 0), (65, 24), (0, 40)]
    solid = cq.Workplane("XY").polyline(outline).close().extrude(3).val()
    return solid, {"loops": [outline], "width": 80, "height": 40, "tolerance": 0.01}


def mesh(solid):
    vertices, triangles = solid.tessellate(0.15, 0.15)
    return {
        "vertices": [c for p in vertices for c in p.toTuple()],
        "indices": [i for t in triangles for i in t],
    }


class GrainTests(unittest.TestCase):
    def test_sheet_axes_follow_a_rotated_and_translated_asymmetric_part(self):
        solid, profile = fixture()
        placed = (
            solid.rotate((0, 0, 0), (0, 0, 1), 37).rotate((0, 0, 0), (1, 0, 0), 63).translate((500, -90, 60))
        )
        basis = mesh_sheet_basis(mesh(placed), profile)
        self.assertIsNotNone(basis)
        c, s = np.cos(np.deg2rad(37)), np.sin(np.deg2rad(37))
        a, b = np.cos(np.deg2rad(63)), np.sin(np.deg2rad(63))
        np.testing.assert_allclose(basis["xAxis"], [c, s * a, s * b], atol=1e-5)
        np.testing.assert_allclose(basis["yAxis"], [-s, c * a, c * b], atol=1e-5)

    def test_mirrored_placement_keeps_the_profile_reference(self):
        solid, profile = fixture()
        basis = mesh_sheet_basis(mesh(solid.mirror("YZ")), profile)
        np.testing.assert_allclose(basis["xAxis"], [-1, 0, 0], atol=1e-5)
        np.testing.assert_allclose(basis["yAxis"], [0, 1, 0], atol=1e-5)

    def test_each_occurrence_gets_a_frame_without_changing_cutting_geometry(self):
        solid, profile = fixture()
        project = {
            "parts": [
                {
                    "id": "rib",
                    "profile": profile,
                    "mesh": mesh(solid),
                    "cut": 2,
                    "quantity": 3,
                    "instances": [
                        {"id": "a", "mesh": mesh(solid)},
                        {
                            "id": "b",
                            "mesh": mesh(solid.rotate((0, 0, 0), (0, 1, 0), 90).translate((0, 80, 0))),
                        },
                    ],
                }
            ]
        }
        before = copy.deepcopy(project)
        prepared = prepare_sheet_frames(project)
        self.assertEqual(project, before)
        p = prepared["parts"][0]
        self.assertEqual(p["profile"], profile)
        self.assertEqual(p["cut"], 2)
        self.assertEqual(len([i for i in p["instances"] if "sheetBasis" in i]), 2)
        self.assertEqual(prepare_sheet_frames(prepared), prepared)
        self.assertLess(
            abs(np.dot(p["instances"][0]["sheetBasis"]["xAxis"], p["instances"][1]["sheetBasis"]["xAxis"])),
            0.001,
        )

    def test_mismatched_profile_does_not_show_a_guessed_grain_direction(self):
        solid, profile = fixture()
        profile["loops"] = [[(0, 0), (10, 0), (10, 10), (0, 10)]]
        self.assertIsNone(mesh_sheet_basis(mesh(solid), profile))


if __name__ == "__main__":
    unittest.main()
