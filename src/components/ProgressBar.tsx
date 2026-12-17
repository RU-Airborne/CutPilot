import { progressSegments } from '../model';
import { quantityComplete, targetCount } from '../quantities';
import type { Part } from '../types';

/** A part keeps its recorded cuts even when excluded from the assembly totals. */
export function CutProgress({ part, className = 'mini-track' }: { part: Part; className?: string }) {
  const target = targetCount(part),
    cut = Math.min(part.cut, target);
  return (
    <div
      className={`${className} piece-progress${quantityComplete(part) ? ' is-complete' : ''}`}
      role="progressbar"
      aria-label={`${part.name}: pieces cut`}
      aria-valuemin={0}
      aria-valuemax={target}
      aria-valuenow={cut}
      aria-valuetext={`${part.cut} of ${target} pieces cut`}
    >
      <i style={{ width: `${target ? (cut / target) * 100 : 0}%` }} />
    </div>
  );
}

export const progressStates = [
  { key: 'cut', label: 'Cut', description: 'Completed pieces' },
  { key: 'reviewed', label: 'Reviewed', description: 'Ready to cut, with no pieces cut yet' },
  { key: 'partial', label: 'Partial', description: 'Pieces still needed from partly cut groups' },
  { key: 'remaining', label: 'Remaining', description: 'Uncut pieces still needing review' },
] as const;
export default function ProgressBar({
  parts,
  className = 'progress-track',
  legend = false,
}: {
  parts: Part[];
  className?: string;
  legend?: boolean;
}) {
  const segments = progressSegments(parts),
    total = Object.values(segments).reduce((sum, n) => sum + n, 0);
  return (
    <>
      <div
        className={`${className} segmented-progress`}
        role="img"
        aria-label={progressStates.map((s) => `${s.label}: ${segments[s.key]}`).join(', ')}
      >
        {progressStates.map((s) => (
          <i
            key={s.key}
            className={`progress-${s.key}`}
            style={{ width: `${total ? (segments[s.key] / total) * 100 : 0}%` }}
            title={`${s.label}: ${segments[s.key]}. ${s.description}`}
          />
        ))}
      </div>
      {legend && (
        <div className="progress-legend">
          {progressStates.map((s) => (
            <span key={s.key} title={s.description}>
              <i className={`progress-${s.key}`} />
              {s.label} <b>{segments[s.key]}</b>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
