import { useState } from 'react';
import { X, ArrowLeft } from 'lucide-react';
import type { Part } from '../types';
import { quantityComplete, spareCount, targetCount } from '../quantities';
import { stockThickness, thicknessLabel } from '../stock';
import { subsystem } from '../tracker';
import { materialColor } from '../materials';
import { useUnits } from '../units';
import QuantityInput from './QuantityInput';
import { CutProgress } from './ProgressBar';

interface Props {
  onClose: () => void;
  part: Part;
  waitingForCad: boolean;
  onReview: () => void;
  onCut: (count: number) => void;
  onComment: (notes: string) => void;
}

export default function TrackerEntry({ onClose, part, waitingForCad, onReview, onCut, onComment }: Props) {
  const { units } = useUnits();
  const [comment, setComment] = useState<string | null>(null);
  const target = targetCount(part);
  const pending = part.sourceStale || waitingForCad;
  const details = part.included
    ? [part.material || 'Material not set', thicknessLabel(stockThickness(part), units), subsystem(part)]
        .filter(Boolean)
        .join(' · ')
    : 'Excluded from cutting';
  function saveComment() {
    if (comment !== null && comment !== part.notes) onComment(comment);
    setComment(null);
  }
  return (
    <section className="inspector tracker-entry" aria-label={`Cuts and comments for ${part.name}`}>
      <header className="inspector-head">
        <div className="inspector-name">
          <h3 title={part.name}>{part.name}</h3>
          <span title={details}>
            {part.included && (
              <i
                className="material-dot"
                aria-hidden="true"
                style={{ background: materialColor(part.material) }}
              />
            )}
            {details}
          </span>
        </div>
        <button className="close-part" title="Close part" aria-label="Close part" onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      {!part.included && (
        <div className="cut-control">
          <span>
            {part.cut} / {target} cut
          </span>
          <CutProgress part={part} className="cut-progress" />
        </div>
      )}
      {part.included && (
        <div className="tracker-entry-fields">
          <div className={'cut-control ' + (quantityComplete(part) ? 'is-complete' : '')}>
            <div className="cut-control-label">
              <strong>Pieces cut</strong>
              {spareCount(part) > 0 && (
                <span>
                  {part.quantity} required · {spareCount(part)} spare
                </span>
              )}
            </div>
            <QuantityInput
              label="Pieces cut"
              value={part.cut}
              min={part.subassemblyCut ?? 0}
              max={100000}
              target={target}
              onCommit={onCut}
            />
            <CutProgress part={part} className="cut-progress" />
            {!!part.subassemblyCut && (
              <small>
                {part.subassemblyCut} from linked assemblies. Edit these cuts where you recorded them.
              </small>
            )}
            <small>
              {pending
                ? 'Recording against the loaded CAD revision'
                : part.previousCut
                  ? 'Compare previous cuts in Part review'
                  : part.cut === target
                    ? 'Complete'
                    : part.cut > target
                      ? `${part.cut - target} extra`
                      : `${target - part.cut} remaining`}
              {part.cutDate && ` · Last cut ${part.cutDate}`}
            </small>
          </div>
          <div className="entry-comments">
            <div>
              <label htmlFor="tracker-comment">Comments</label>
              {comment !== null && comment !== part.notes && (
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={saveComment}>
                  Save comment
                </button>
              )}
            </div>
            <textarea
              id="tracker-comment"
              rows={2}
              placeholder="Add a comment…"
              value={comment ?? part.notes}
              onChange={(e) => setComment(e.target.value)}
              onBlur={saveComment}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  saveComment();
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setComment(null);
                }
              }}
            />
          </div>
        </div>
      )}
      <button className="back-to-review" onClick={onReview}>
        <ArrowLeft size={15} />
        Go back to review part
      </button>
    </section>
  );
}
