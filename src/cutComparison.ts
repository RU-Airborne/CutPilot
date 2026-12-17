import type { Part, Profile, Point } from './types';
import { taperMode } from './taper';

// Match the actual closed cutting segments, independent of loop order,
// winding and starting vertex. Do not round away changes to small slots.
function segments(loops: Point[][], point = (x: number, y: number) => x + ',' + y) {
  return loops
    .map((loop) => {
      const points = loop.map(([x, y]) => point(x, y));
      return points
        .map((a, i) => {
          const b = points[(i + 1) % points.length];
          return a < b ? a + ':' + b : b + ':' + a;
        })
        .sort()
        .join(';');
    })
    .sort()
    .join('|');
}
function equivalent(a: Profile, b: Profile) {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.method === b.method &&
    segments(a.loops) === segments(b.loops) &&
    segments(a.cutLines ?? []) === segments(b.cutLines ?? [])
  );
}
// SolidWorks can give a mirrored body a different local frame. Compare every
// cut edge, including holes, with a single transform for the entire profile.
// Only this reflection check absorbs floating-point noise from subtraction.
export function sameMirrorCut(original: Part, mirror: Part) {
  const a = original.profile,
    b = mirror.profile;
  if (
    !a ||
    !b ||
    original.thickness == null ||
    original.thickness !== mirror.thickness ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.method !== b.method ||
    a.projection !== b.projection ||
    original.grain !== mirror.grain
  )
    return false;
  const signature = (p: Profile, flipX = false, flipY = false) => {
    const coord = (v: number) => Number(v.toFixed(8));
    const point = (x: number, y: number) =>
      coord(flipX ? p.width - x : x) + ',' + coord(flipY ? p.height - y : y);
    return segments(p.loops, point) + '/' + segments(p.cutLines ?? [], point);
  };
  const target = signature(b);
  for (const [x, y] of [
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ]) {
    const angle = x === y ? original.grainAngle : -original.grainAngle;
    if (original.grain !== 'free' && (angle - mirror.grainAngle) % 180 !== 0) continue;
    if (signature(a, x, y) === target) return true;
  }
  return false;
}

export function sameCut(old: Part, fresh: Part) {
  if (old.thickness === null || old.thickness !== fresh.thickness || !old.profile || !fresh.profile)
    return false;
  const next = fresh.profileOptions?.[taperMode(old)] ?? fresh.profile;
  return equivalent(old.profile, next);
}
