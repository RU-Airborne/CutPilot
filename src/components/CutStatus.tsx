import { cadReadyForReview } from '../model';
import type { Part } from '../types';
import { quantityComplete } from '../quantities';
export default function CutStatus({ part, waitingForCad = false }: { part: Part; waitingForCad?: boolean }) {
  if (part.sourceStale)
    return (
      <span className="cut-status updated">
        <i />
        Saved CAD
      </span>
    );
  if (cadReadyForReview(part, waitingForCad))
    return (
      <span className="cut-status updated">
        <i />
        CAD updated
      </span>
    );
  const state = quantityComplete(part) ? 'cut' : part.cut > 0 ? 'partial' : 'uncut';
  return (
    <span className={`cut-status ${state}`}>
      <i />
      {state === 'cut' ? 'Cut' : state === 'partial' ? 'Partly cut' : 'Uncut'}
    </span>
  );
}
