import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useTrackerPreview } from './TrackerPreview';
import InspectorSlot from './InspectorSlot';
import { previewTracker, trackerSourceWarnings } from '../tracker';
import type { Part, Project } from '../types';
import { ready } from '../model';
import { assemblyPending } from '../github';
import { targetCount, quantityComplete } from '../quantities';
import { materialColor } from '../materials';
import { stockThickness, thicknessLabel } from '../stock';
import { useUnits } from '../units';
import GroupedPartRows, { PartTableLink } from './GroupedPartRows';
import CutStatus from './CutStatus';
import QueueSearch, { matchesPart } from './QueueSearch';
import PartNavigation from './PartNavigation';
import TrackerEntry from './TrackerEntry';

interface Props {
  project: Project;
  onChange: (project: Project) => void;
  selected: string;
  navigationHost?: HTMLElement | null;
  navigationEnabled?: boolean;
  onSelect: (id: string) => void;
  onReview: (id: string) => void;
  onCut: (part: Part, count: number) => void;
  onComment: (part: Part, notes: string) => void;
  run: (label: string, work: () => Promise<void>) => Promise<void>;
  onNotice: (message: string) => void;
}
function api() {
  if (!window.cutpilot) throw new Error('Open the CutPilot desktop app to use this action.');
  return window.cutpilot;
}

export default function Tracker({
  project,
  onChange,
  selected,
  onSelect,
  navigationHost,
  navigationEnabled = true,
  onReview,
  onCut,
  onComment,
  run,
  onNotice,
}: Props) {
  const { units } = useUnits();
  const panel = useRef<HTMLElement>(null);
  const { setPreview, previewDialog } = useTrackerPreview(project, onChange, onNotice);
  const [query, setQuery] = useState('');
  const [queue, setQueue] = useState<'uncut' | 'cut'>('uncut');
  const included = project.parts.filter((p) => p.included),
    cut = included.filter(quantityComplete),
    uncut = included.filter((p) => !quantityComplete(p));
  const waitingForCad = assemblyPending(project),
    awaitingParts = waitingForCad && !project.parts.length;
  const part = project.parts.find((p) => p.id === selected);
  const visible = (queue === 'cut' ? cut : uncut).filter((p) => matchesPart(p, query));
  // Selecting a different part follows it. Editing the current count keeps the work queue in place.
  const lastSelection = useRef<string>();
  useEffect(() => {
    if (lastSelection.current === selected) return;
    lastSelection.current = selected;
    if (!part?.included) return;
    setQueue(quantityComplete(part) ? 'cut' : 'uncut');
    if (!matchesPart(part, query)) setQuery('');
  }, [part, selected, query]);
  useEffect(() => {
    panel.current?.querySelector('.part-data-row.selected')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, queue]);
  function pickQueue(next: 'uncut' | 'cut') {
    if (part && quantityComplete(part) !== (next === 'cut')) onSelect('');
    setQueue(next);
  }
  function editCell(id: string, field: 'cut' | 'comment') {
    onSelect(id);
    requestAnimationFrame(() => {
      const target = panel.current?.querySelector<HTMLElement>(
        field === 'comment' ? '#tracker-comment' : '.cut-counter input:not(:disabled)'
      );
      target?.focus();
      if (target instanceof HTMLInputElement) target.select();
    });
  }
  async function importFile() {
    await run('Reading tracker…', async () => {
      const result = await api().importTracker();
      if (!result) return;
      const sourceWarnings = [...trackerSourceWarnings(project.gitSource, result.source), ...result.warnings];
      const proposed = previewTracker(project, result.rows);
      setPreview({
        ...proposed,
        base: project,
        sourceRows: result.rows,
        sourceWarnings,
        useStatus: false,
        warnings: [...sourceWarnings, ...proposed.warnings],
      });
    });
  }
  return (
    <section className="tracker-page cut-tracker" ref={panel}>
      <div className="tracker-browser">
        <div className="queue-toolbar">
          <div className="queue-filter">
            <div className="queue-tabs" role="tablist" aria-label="Cut status">
              <button
                role="tab"
                disabled={awaitingParts}
                aria-selected={queue === 'uncut'}
                onClick={() => pickQueue('uncut')}
              >
                <i className="queue-dot uncut" />
                Uncut {!awaitingParts && <b>{uncut.length}</b>}
              </button>
              <button
                role="tab"
                disabled={awaitingParts}
                aria-selected={queue === 'cut'}
                onClick={() => pickQueue('cut')}
              >
                <i className="queue-dot cut" />
                Cut {!awaitingParts && <b>{cut.length}</b>}
              </button>
            </div>
          </div>
          <QueueSearch value={query} onChange={setQuery} />
          {!project.googleSheet && (
            <button className="tracker-import" onClick={importFile}>
              <Download size={15} />
              Import CSV / XLSX
            </button>
          )}
        </div>
        <div className="tracker-content">
          <div className="tracker-queue tracker-table-wrap">
            <table className="tracker-table production-table">
              <thead>
                <tr>
                  <th>Part</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th>Cut / total</th>
                  <th>Comments</th>
                </tr>
              </thead>
              <tbody key={queue}>
                <GroupedPartRows
                  parts={visible}
                  columns={5}
                  renderNavigation={
                    navigationHost
                      ? (order) => (
                          <PartNavigation
                            key={query}
                            host={navigationHost}
                            order={order}
                            selected={selected}
                            onSelect={onSelect}
                            enabled={navigationEnabled}
                            leftQueue={!!part?.included && quantityComplete(part) !== (queue === 'cut')}
                          />
                        )
                      : undefined
                  }
                  renderPart={(p, depth) => (
                    <tr
                      className={'part-data-row' + (selected === p.id ? ' selected' : '')}
                      key={p.id}
                      onClick={(event) => {
                        if (event.target instanceof Element && !event.target.closest('button'))
                          onSelect(p.id);
                      }}
                    >
                      <td>
                        <PartTableLink
                          part={p}
                          depth={depth}
                          onSelect={onSelect}
                          current={selected === p.id}
                        />
                      </td>
                      <td>
                        {!ready(p) && !p.cadUpdated && <span className="review-needed">Needs review · </span>}
                        <i className="material-dot" style={{ background: materialColor(p.material) }} />
                        {p.material || '—'}
                        <small className="stock-detail">{thicknessLabel(stockThickness(p), units)}</small>
                      </td>
                      <td>
                        <CutStatus part={p} waitingForCad={waitingForCad} />
                      </td>
                      <td>
                        <button
                          className="tracker-cell-button"
                          onClick={() => editCell(p.id, 'cut')}
                          aria-label={`Edit pieces cut for ${p.name}`}
                        >
                          {p.cut} / {targetCount(p)}
                        </button>
                      </td>
                      <td>
                        {p.notes && (
                          <button
                            className="tracker-cell-button comment-preview"
                            onClick={() => editCell(p.id, 'comment')}
                            aria-label={`Edit comments for ${p.name}`}
                            title={p.notes}
                          >
                            {p.notes}
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                />
                {!visible.length && (
                  <tr>
                    <td colSpan={5} className="queue-empty">
                      {awaitingParts ? (
                        'Waiting for the prepared part list'
                      ) : query ? (
                        <button onClick={() => setQuery('')}>No matches · Clear search</button>
                      ) : queue === 'cut' ? (
                        'No completed parts'
                      ) : (
                        'No unfinished parts'
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <InspectorSlot>
        {part && (
          <TrackerEntry
            key={JSON.stringify([part.id, part.revision])}
            part={part}
            waitingForCad={waitingForCad}
            onClose={() => onSelect('')}
            onReview={() => onReview(part.id)}
            onCut={(count) => onCut(part, count)}
            onComment={(notes) => onComment(part, notes)}
          />
        )}
      </InspectorSlot>
      {previewDialog}
    </section>
  );
}
