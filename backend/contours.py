"""Ordered CAD wire sampling shared by cutting contours and display faces."""

import math

import cadquery as cq
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.BRepTools import BRepTools_WireExplorer
from OCP.GCPnts import GCPnts_QuasiUniformDeflection
from OCP.TopAbs import TopAbs_REVERSED

TOLERANCE = 0.01  # maximum chord deflection, mm


def wire_points(wire, plane):
    """Sample ordered, oriented edges, omitting duplicate junctions."""
    points = []
    explorer = BRepTools_WireExplorer(wire.wrapped)
    while explorer.More():
        edge = explorer.Current()
        curve = BRepAdaptor_Curve(edge)
        sampler = GCPnts_QuasiUniformDeflection(curve, TOLERANCE)
        if not sampler.IsDone():
            raise ValueError("A curve could not be sampled reliably.")
        edge_points = [sampler.Value(i) for i in range(1, sampler.NbPoints() + 1)]
        if edge.Orientation() == TopAbs_REVERSED:
            edge_points.reverse()
        for v in edge_points:
            p = plane.toLocalCoords(cq.Vector(v.X(), v.Y(), v.Z()))
            xy = [round(p.x, 6), round(p.y, 6)]
            if not points or math.dist(points[-1], xy) > 1e-6:
                points.append(xy)
        explorer.Next()
    if len(points) > 1 and math.dist(points[0], points[-1]) < 1e-5:
        points.pop()
    if len(points) < 3:
        raise ValueError("A cutting contour has fewer than three points.")
    return points
