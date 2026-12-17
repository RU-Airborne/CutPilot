import type { Part } from '../types';
import { grainDirection } from '../grain';

export default function GrainIndicator({
  part,
  alignToProfile = true,
}: {
  part: Part;
  alignToProfile?: boolean;
}) {
  const direction = grainDirection(part),
    description = `Grain: ${direction.label}${direction.angle === null ? '' : `, ${direction.angle}°`}`;
  return (
    <span
      className="grain-indicator"
      role="img"
      aria-label={description}
      title={`${description}. BalsaNest reads the grain rule from the exported PDF. The cutting paths stay the same.`}
    >
      <svg
        aria-hidden="true"
        viewBox="-40 -40 80 80"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {direction.angle === null ? (
          <>
            <path d="M24 0a24 24 0 0 1-48 0a24 24 0 0 1 48 0" />
            <path d="M11 -17l9 4 2-10M-11 17l-9-4-2 10" />
          </>
        ) : (
          <g
            transform={`rotate(${alignToProfile ? -direction.angle : part.grain === 'perpendicular' ? -90 : 0})`}
          >
            <path d="M-28 0H28M-21 -6L-28 0l7 6M21 -6l7 6-7 6" />
          </g>
        )}
      </svg>
      <span>{direction.label}</span>
    </span>
  );
}
