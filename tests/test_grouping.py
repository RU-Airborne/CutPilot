import copy
import unittest

from shapely import affinity
from shapely.geometry import Polygon

from backend.grouping import merge_identical


def part(id, polygon=None, **changes):
    polygon = polygon or Polygon([(0, 0), (50, 0), (50, 20), (0, 20)], [[(5, 5), (8, 5), (8, 8), (5, 8)]])
    loops = [list(ring.coords)[:-1] for ring in [polygon.exterior, *polygon.interiors]]
    return dict(
        id=id,
        name="Rib · body " + id,
        sourceName="Rib · body " + id,
        assemblyPath="Assembly[1]/Rib[1]",
        profile={"loops": loops, "width": 50, "height": 20, "tolerance": 0.01},
        mesh={"vertices": [0, 0, 0, 1, 0, 0, 0, 1, 0], "indices": [0, 1, 2]},
        thickness=3,
        material="Balsa",
        revision="",
        grain="parallel",
        grainAngle=0,
        included=True,
        notes="",
        issue=None,
        **{"reviewed": True, "cut": 0, "quantity": 1, **changes},
    )


class GroupingTests(unittest.TestCase):
    def test_identical_bodies_share_quantity_and_keep_placements_and_progress(self):
        project = {"parts": [part("1", cut=1), part("2", reviewed=False)]}
        before = copy.deepcopy(project)
        grouped = merge_identical(project)
        self.assertEqual(project, before)
        self.assertEqual(len(grouped["parts"]), 1)
        p = grouped["parts"][0]
        self.assertEqual(p["name"], "Rib")
        self.assertEqual((p["quantity"], p["cut"], p["reviewed"]), (2, 1, False))
        self.assertEqual([i["id"] for i in p["instances"]], ["1", "2"])
        self.assertEqual(merge_identical(grouped), grouped)

    def test_rotated_and_flipped_outlines_merge_but_different_holes_do_not(self):
        shape = Polygon([(0, 0), (50, 0), (45, 20), (0, 20)], [[(5, 5), (8, 5), (8, 8), (5, 8)]])
        rotated = affinity.translate(affinity.rotate(shape, 37), 200, -90)
        flipped = affinity.scale(shape, xfact=-1)
        different = Polygon(shape.exterior, [[(15, 5), (18, 5), (18, 8), (15, 8)]])
        grouped = merge_identical(
            {"parts": [part("1", shape), part("2", rotated), part("3", flipped), part("4", different)]}
        )
        self.assertEqual(sorted(p["quantity"] for p in grouped["parts"]), [1, 3])

    def test_stock_material_and_revisions_are_not_combined(self):
        parts = [part(str(i)) for i in range(5)]
        parts[1]["stockThickness"] = 6.35
        parts[2]["material"] = "Plywood"
        parts[3]["revision"] = "B"
        parts[4]["thickness"] = 6.35
        self.assertEqual(len(merge_identical({"parts": parts})["parts"]), 5)

    def test_side_views_match_closed_edges_but_keep_different_tapers_separate(self):
        first = part("1")
        second = part("2")
        different = part("3")
        outside = first["profile"]["loops"][0]
        inside = [[0.1, 0.1], [49.9, 0.1], [49.9, 19.9], [0.1, 19.9]]
        for p in (first, second, different):
            p["profile"]["method"] = "side-view"
        first["profile"]["cutLines"] = [outside, inside]
        second["profile"]["cutLines"] = [outside[2:] + outside[:2], inside[1:] + inside[:1]]
        different["profile"]["cutLines"] = [outside, [[0.2, 0.2], [49.8, 0.2], [49.8, 19.8], [0.2, 19.8]]]
        grouped = merge_identical({"parts": [first, second, different]})
        self.assertEqual([p["quantity"] for p in grouped["parts"]], [2, 1])

    def test_linked_tracker_identities_are_preserved(self):
        project = {"googleSheet": {"spreadsheetId": "existing"}, "parts": [part("1"), part("2")]}
        self.assertIs(merge_identical(project), project)

    def test_material_allocations_survive_reopen_even_when_their_materials_become_equal(self):
        project = {
            "parts": [
                part("1", allocationId="balsa", quantity=2, spare=1, cut=2),
                part("2", allocationId="ply", quantity=2, spare=1),
            ]
        }
        grouped = merge_identical(project)
        self.assertEqual(len(grouped["parts"]), 2)
        self.assertEqual([p["cut"] for p in grouped["parts"]], [2, 0])
        self.assertEqual([p["spare"] for p in grouped["parts"]], [1, 1])
        self.assertEqual(merge_identical(grouped), grouped)

    def test_spare_targets_are_preserved_and_do_not_overflow_when_groups_merge(self):
        grouped = merge_identical({"parts": [part("1", spare=2), part("2", spare=3)]})
        self.assertEqual((grouped["parts"][0]["quantity"], grouped["parts"][0]["spare"]), (2, 5))
        self.assertEqual(
            len(merge_identical({"parts": [part("1", quantity=99999, spare=1), part("2")]})["parts"]), 2
        )

    def test_equal_larger_faces_do_not_hide_different_smaller_faces(self):
        a, b = part("1"), part("2")
        for p, offset in ((a, 0.1), (b, 0.3)):
            p["profileOptions"] = {key: copy.deepcopy(p["profile"]) for key in ("larger", "smaller", "side")}
            p["profileOptions"]["smaller"]["loops"][0] = [
                [offset, offset],
                [50 - offset, offset],
                [50 - offset, 20 - offset],
                [offset, 20 - offset],
            ]
        self.assertEqual(len(merge_identical({"parts": [a, b]})["parts"]), 2)


if __name__ == "__main__":
    unittest.main()
