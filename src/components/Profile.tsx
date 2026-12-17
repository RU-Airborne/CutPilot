import type { Part } from '../types';
import { dimensions, useUnits } from '../units';
import GrainIndicator from './GrainIndicator';
export default function Profile({
  part,
  compact = false,
  showGrain = false,
}: {
  part: Part;
  compact?: boolean;
  showGrain?: boolean;
}) {
  const { units } = useUnits();
  if (!part.profile) return <div className="no-profile">No verified flat profile</div>;
  const { loops, width, height } = part.profile;
  const margin = Math.max(width, height) * 0.08;
  const shape = (
    <svg
      className={'profile-svg' + (compact ? ' compact' : '')}
      role="img"
      aria-label={`Flat PDF preview of ${part.name}, ${dimensions(width, height, units)}`}
      viewBox={`${-margin} ${-margin} ${width + 2 * margin} ${height + 2 * margin}`}
    >
      <g transform={`translate(0 ${height}) scale(1 -1)`}>
        <path
          d={loops.map((l) => 'M' + l.map((p) => p.join(',')).join(' L') + ' Z').join(' ')}
          fillRule="evenodd"
          fill="currentColor"
          fillOpacity=".08"
        />
        <path
          d={(part.profile.cutLines || loops)
            .map((l) => 'M' + l.map((p) => p.join(',')).join(' L') + ' Z')
            .join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
  if (!showGrain || compact) return shape;
  return (
    <div className="profile-visual">
      {shape}
      <div className="grain-guide">
        <GrainIndicator part={part} />
      </div>
    </div>
  );
}
