import { useState } from 'react';
import { Download } from 'lucide-react';
import { cadReadyForReview, ready } from '../model';
import { useUnits } from '../units';
import { stockThickness, thicknessLabel } from '../stock';
import type { Part } from '../types';
import { spareCount, targetCount, quantityComplete } from '../quantities';
import { materialColor } from '../materials';
import GroupedPartRows, { PartTableLink } from './GroupedPartRows';
import QueueSearch, { matchesPart } from './QueueSearch';
import CutStatus from './CutStatus';
import { CutProgress } from './ProgressBar';
export default function CuttingFiles({
  parts,
  busy,
  onExport,
  onSelect,
  waitingForCad = false,
}: {
  parts: Part[];
  waitingForCad?: boolean;
  busy: boolean;
  onExport: (ids?: string[]) => void;
  onSelect: (id: string) => void;
}) {
  const { units } = useUnits();
  const [query, setQuery] = useState('');
  const included = parts.filter((p) => p.included),
    reviewed = included.filter(ready);
  const queues = {
    review: included.filter((p) => !quantityComplete(p) && !ready(p)),
    ready: included.filter((p) => !quantityComplete(p) && ready(p)),
    cut: included.filter(quantityComplete),
  };
  const [queue, setQueue] = useState<'review' | 'ready' | 'cut'>(() =>
    queues.ready.length ? 'ready' : queues.review.length ? 'review' : 'cut'
  );
  const visible = queues[queue].filter((p) => matchesPart(p, query));
  const labels = { review: 'To review', ready: 'Ready to cut', cut: 'Cut' };
  return (
    <section className="tracker-page cutting-files">
      <div className="queue-toolbar">
        <div className="queue-tabs" role="tablist" aria-label="Cutting queues">
          {(['review', 'ready', 'cut'] as const).map((key) => (
            <button role="tab" key={key} aria-selected={queue === key} onClick={() => setQueue(key)}>
              <i className={`queue-dot ${key}`} />
              {labels[key]} <b>{queues[key].length}</b>
            </button>
          ))}
        </div>
        <QueueSearch value={query} onChange={setQuery} />
        <div className="tracker-header cutting-actions">
          <span>
            {reviewed.length} reviewed {reviewed.length === 1 ? 'part' : 'parts'} across all tabs
          </span>
          <button className="primary" disabled={busy || !reviewed.length} onClick={() => onExport()}>
            <Download size={16} />
            Export all reviewed parts
          </button>
        </div>
      </div>
      <div className="tracker-table-wrap">
        <table className="tracker-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Material</th>
              <th>Thickness</th>
              <th>Required</th>
              <th>Spare</th>
              <th>Cut / total</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody key={queue}>
            <GroupedPartRows
              parts={visible}
              columns={8}
              renderPart={(p, depth) => (
                <tr className="part-data-row" key={p.id}>
                  <td>
                    <PartTableLink part={p} depth={depth} onSelect={onSelect} />
                  </td>
                  <td>
                    <i className="material-dot" style={{ background: materialColor(p.material) }} />
                    {p.material || '—'}
                  </td>
                  <td>{thicknessLabel(stockThickness(p), units)}</td>
                  <td>{p.quantity}</td>
                  <td>{spareCount(p)}</td>
                  <td>
                    <div className={'file-cut-progress ' + (quantityComplete(p) ? 'is-complete' : '')}>
                      <span>
                        {p.cut} / {targetCount(p)}
                      </span>
                      <CutProgress part={p} />
                    </div>
                  </td>
                  <td>
                    {p.sourceStale || p.cut > 0 || cadReadyForReview(p, waitingForCad) ? (
                      <CutStatus part={p} waitingForCad={waitingForCad} />
                    ) : (
                      <span className={'status ' + (ready(p) ? 'pending' : 'review')}>
                        {ready(p) ? 'Ready to cut' : 'To review'}
                      </span>
                    )}
                  </td>
                  <td>
                    {ready(p) ? (
                      <button disabled={busy} onClick={() => onExport([p.id])}>
                        <Download size={14} />
                        Export PDF
                      </button>
                    ) : (
                      <button onClick={() => onSelect(p.id)}>Review part</button>
                    )}
                  </td>
                </tr>
              )}
            />
            {!visible.length && (
              <tr>
                <td colSpan={8} className="queue-empty">
                  {query ? (
                    <button onClick={() => setQuery('')}>No matches · Clear search</button>
                  ) : queue === 'review' ? (
                    'No parts to review'
                  ) : queue === 'ready' ? (
                    'No parts ready to cut'
                  ) : (
                    'No completed parts'
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
