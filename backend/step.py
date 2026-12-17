"""Read STEP occurrences without importing unused face styling and layers."""

from __future__ import annotations

import re

import cadquery as cq
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.XCAFDoc import XCAFDoc_DocumentTool


def _name(label):
    attribute = TDataStd_Name()
    return (
        str(attribute.Get().ToExtString()) if label.FindAttribute(TDataStd_Name.GetID_s(), attribute) else ""
    )


def step_occurrences(filename):
    """Yield (shape, display name, occurrence path, placement) for each leaf.

    SOLIDWORKS often writes generated NAUO occurrence labels. Display the
    referenced product name in that case, retaining occurrence identity in the
    path. The bounded XCAF traversal also avoids CadQuery's per-face metadata
    processing, which can dominate otherwise small aircraft assemblies.
    """
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    reader.SetColorMode(False)
    reader.SetLayerMode(False)
    reader.SetSHUOMode(False)
    Interface_Static.SetCVal_s("xstep.cascade.unit", "MM")
    Interface_Static.SetIVal_s("read.stepcaf.subshapes.name", 0)
    if reader.ReadFile(str(filename)) != IFSelect_RetDone:
        raise ValueError("The STEP file could not be read.")
    document = TDocStd_Document(TCollection_ExtendedString("XCAF"))
    if not reader.Transfer(document):
        raise ValueError("The STEP geometry could not be loaded.")
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    roots = TDF_LabelSequence()
    shapes.GetFreeShapes(roots)

    def walk(label, parent_location, path, index, depth=0):
        if depth > 100:
            raise ValueError("The STEP assembly hierarchy is too deep.")
        target = label
        location = parent_location
        reference = shapes.IsReference_s(label)
        if reference:
            target = TDF_Label()
            if not shapes.GetReferredShape_s(label, target):
                raise ValueError("A STEP component reference could not be resolved.")
            location = location * cq.Location(shapes.GetLocation_s(label))
        occurrence_name, product_name = _name(label), _name(target)
        generated = not occurrence_name or re.fullmatch(r"NAUO\d+|\d+", occurrence_name, re.I)
        name = (product_name if generated else occurrence_name) or f"Part {index}"
        current_path = f"{path}/{name}[{index}]" if path else f"{name}[{index}]"
        if shapes.IsAssembly_s(target):
            if not reference:
                location = location * cq.Location(shapes.GetLocation_s(target))
            children = TDF_LabelSequence()
            shapes.GetComponents_s(target, children)
            for child_index in range(1, children.Length() + 1):
                yield from walk(children.Value(child_index), location, current_path, child_index, depth + 1)
        else:
            shape = shapes.GetShape_s(target)
            if shape.IsNull():
                raise ValueError(f"No geometry was found for {name}.")
            # GetShape retains a leaf's own location; reference placements above
            # are additional transforms and must be applied exactly once.
            yield cq.Shape.cast(shape), name, current_path, location

    for index in range(1, roots.Length() + 1):
        yield from walk(roots.Value(index), cq.Location(), "", index)
