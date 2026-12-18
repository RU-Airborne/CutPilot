import { Box3, Vector3 } from 'three';
import { LANE_COUNT } from './branches';
import { materialColor, stockKey } from './materials';
import type { Part } from './types';

// Custom stock names can hash to the same swatch. Preserve the standard
// swatches and use a free colour for a collision within this model.
export function materialPalette(names: string[]) {
  const keys = [...new Set(names.map(stockKey))].sort();
  const palette = new Map<string, string>(),
    used = new Set(keys.map(materialColor));
  const available = Array.from({ length: LANE_COUNT }, (_, i) => 'var(--material-' + i + ')').filter(
    (c) => !used.has(c)
  );
  const taken = new Set<string>();
  for (const name of keys) {
    let color = materialColor(name);
    if (taken.has(color) && available.length) color = available.shift()!;
    taken.add(color);
    palette.set(name, color);
  }
  return (name: string) => palette.get(stockKey(name)) ?? materialColor(name);
}

// Repeated bodies frequently have exactly the same path. Number them in
// assembly space, independent of which allocation owns them or camera angle.
export function placements(groups: Part[]) {
  const bounds = new Box3();
  const items = groups.flatMap((part) =>
    (part.instances ?? []).map((instance) => {
      const box = new Box3().setFromArray(instance.mesh.vertices);
      const center = box.getCenter(new Vector3());
      bounds.expandByPoint(center);
      return { id: instance.id, path: instance.assemblyPath, part, center };
    })
  );
  const size = bounds.getSize(new Vector3());
  const axis = (['x', 'y', 'z'] as const).reduce((a, b) => (size[b] > size[a] ? b : a));
  return items
    .sort((a, b) => a.center[axis] - b.center[axis] || a.id.localeCompare(b.id))
    .map(({ center, ...item }, i) => ({
      ...item,
      number: i + 1,
      axis: axis.toUpperCase(),
      position: center[axis],
    }));
}

export type MaterialPin = {
  id: string;
  number: number;
  label: string;
  color: string;
  locked?: boolean;
  checked?: boolean;
  dimmed?: boolean;
  highlighted?: boolean;
};

export type MaterialPreview = {
  pins: MaterialPin[];
  hover: string;
  onHover: (id: string) => void;
  toggle: (id: string) => void;
};

export function layoutPins(
  points: { id: string; x: number; y: number; width: number }[],
  width: number,
  height: number
) {
  const occupied: { x: number; y: number; right: number }[] = [];
  return points.map(({ id, x, y, width: w }) => {
    const left = Math.min(Math.max(6, x - w / 2), width - w - 6);
    // Try both sides of the anchor before moving farther away.
    for (let row = 0; row <= Math.ceil(height / 36); row++) {
      for (const sign of [-1, 1]) {
        const top = Math.round(y - 15 + sign * (46 + row * 36));
        if (top < 5 || top + 30 > height - 5) continue;
        if (occupied.some((r) => left < r.right + 6 && left + w + 6 > r.x && Math.abs(top - r.y) < 35))
          continue;
        occupied.push({ x: left, y: top, right: left + w });
        return { id, left, top, dx: x - left - w / 2, dy: y - top - 15 };
      }
    }
    return undefined;
  });
}
