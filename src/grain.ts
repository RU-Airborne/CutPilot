import type { Part } from './types';
export function grainDirection(part: Pick<Part, 'grain' | 'grainAngle'>) {
  const label = { parallel: 'Parallel', perpendicular: 'Perpendicular', free: 'Free' }[part.grain];
  const angle =
    part.grain === 'free'
      ? null
      : (((part.grainAngle + (part.grain === 'perpendicular' ? 90 : 0)) % 360) + 360) % 360;
  return { label, angle };
}
