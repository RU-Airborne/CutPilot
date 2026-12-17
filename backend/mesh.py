"""Display triangulation with complete faces and an absolute millimetre tolerance."""

import cadquery as cq
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepTools import BRepTools
from shapely import constrained_delaunay_triangles
from shapely.geometry import Polygon

from backend.contours import wire_points

DISPLAY_MESH_VERSION = 2


def planar_tessellation(face):
    """Triangulate actual face boundaries when the CAD mesher rejects a planar cap."""
    normal = face.normalAt()
    reference = cq.Vector(1, 0, 0) if abs(normal.x) < 0.9 else cq.Vector(0, 1, 0)
    plane = cq.Plane(
        face.Center(), xDir=(reference - normal * reference.dot(normal)).normalized(), normal=normal
    )
    loops = [wire_points(face.outerWire(), plane)] + [wire_points(w, plane) for w in face.innerWires()]
    polygon = Polygon(loops[0], loops[1:])
    if not polygon.is_valid:
        # Imported faces can have microscopic wire overlaps. Remove only that
        # numerical overlap in the display polygon, never in the cutting B-rep.
        fixed = polygon.buffer(0)
        if (
            fixed.geom_type != "Polygon"
            or fixed.is_empty
            or abs(fixed.area - polygon.area) > max(1e-6, abs(polygon.area) * 1e-8)
            or polygon.hausdorff_distance(fixed) > 0.001
        ):
            return [], []
        polygon = fixed
    if polygon.is_empty or abs(polygon.area - face.Area()) > max(0.01, face.Area() * 0.005):
        return [], []
    vertices, triangles = [], []
    for triangle in constrained_delaunay_triangles(polygon).geoms:
        points = list(triangle.exterior.coords)[:3]
        a, b, c = points
        if (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0:
            points.reverse()
        offset = len(vertices)
        vertices.extend(plane.toWorldCoords(cq.Vector(x, y, 0)) for x, y in points)
        triangles.append((offset, offset + 1, offset + 2))
    return vertices, triangles


def display_tessellation(shape):
    vertices, triangles = [], []
    # A whole-solid mesh can report completion while omitting planar caps on
    # imported ribs. Mesh independent face copies so stale edge triangulations
    # cannot prevent a face from being generated or modify the cutting B-rep.
    for source in shape.Faces():
        face_vertices, face_triangles = [], []
        for tolerance in (0.05, 0.01):
            face = source.copy(mesh=False)
            BRepTools.Clean_s(face.wrapped)
            BRepMesh_IncrementalMesh(face.wrapped, tolerance, False, 0.1, False)
            face_vertices, face_triangles = face.tessellate(tolerance, 0.1)
            if face_triangles:
                break
        if not face_triangles and source.geomType() == "PLANE":
            face_vertices, face_triangles = planar_tessellation(source)
        if not face_triangles and source.Area() > 1e-8:
            raise ValueError(
                "A CAD face could not be drawn completely. Repair the face in SolidWorks and retry."
            )
        offset = len(vertices)
        vertices.extend(face_vertices)
        triangles.extend(tuple(index + offset for index in triangle) for triangle in face_triangles)
    return vertices, triangles
