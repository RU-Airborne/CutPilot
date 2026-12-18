import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { previewTracker } from '../tracker';
import type { Project, TrackerRow } from '../types';
import { useUnits } from '../units';
import { setCutCount } from '../sheets';
import { spareCount } from '../quantities';
import { stockThickness, thicknessLabel } from '../stock';

type Preview = ReturnType<typeof previewTracker> & {
  base: Project;
  sourceRows: TrackerRow[];
  sourceWarnings: string[];
  useStatus: boolean;
};
function ImportPreview({
  preview,
  onApply,
  onClose,
  onUseStatus,
}: {
  preview: Preview;
  onApply: () => void;
  onClose: () => void;
  onUseStatus: (use: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { units } = useUnits();
  const rowCount = `${preview.changes.length} ${preview.changes.length === 1 ? 'row' : 'rows'}`;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal tracker-preview"
      onCancel={onClose}
      aria-labelledby="tracker-preview-title"
    >
      <div className="settings-heading">
        <h2 id="tracker-preview-title">Import tracker</h2>
        <button onClick={onClose} aria-label="Close import preview">
          <X size={16} />
        </button>
      </div>
      <p>{rowCount} will change. Counts replace the local values shown below.</p>
      {preview.sourceRows.some(
        (r) => r.cut === undefined && r.cutStatus?.toLowerCase() === 'cut successfully'
      ) && (
        <label className="checkbox status-import">
          <input
            type="checkbox"
            checked={preview.useStatus}
            onChange={(e) => onUseStatus(e.target.checked)}
          />
          Treat “Cut Successfully” as all required pieces cut, excluding spares
        </label>
      )}
      <div className="tracker-table-wrap">
        <table className="tracker-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Required</th>
              <th>Spare</th>
              <th>Cut</th>
              <th>Other changes</th>
            </tr>
          </thead>
          <tbody>
            {preview.changes.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>
                  {c.before.quantity} → {c.after.quantity}
                </td>
                <td>
                  {spareCount(c.before)} → {spareCount(c.after)}
                </td>
                <td>
                  {c.before.cut} → {c.after.cut}
                </td>
                <td>
                  {(
                    [
                      'name',
                      'pdfUrl',
                      'material',
                      'grain',
                      'stockThickness',
                      'notes',
                      'reviewed',
                      'subsystem',
                      'cadFile',
                      'cadUrl',
                      'cutDate',
                    ] as const
                  )
                    .filter((key) => c.before[key] !== c.after[key])
                    .map(
                      (key) =>
                        ({
                          name: 'Label → ' + c.after.name,
                          pdfUrl: 'Lasercut File',
                          material: 'Material → ' + c.after.material,
                          grain: 'Grain → ' + c.after.grain,
                          stockThickness: 'Thickness → ' + thicknessLabel(stockThickness(c.after), units),
                          notes: 'Comments → ' + (c.after.notes || '(cleared)'),
                          reviewed: 'Readiness',
                          subsystem: 'Subsystem',
                          cadFile: 'CAD file',
                          cadUrl: 'CAD link',
                          cutDate: 'Date cut',
                        })[key]
                    )
                    .join(', ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!preview.warnings.length && (
        <ul className="tracker-warnings">
          {preview.warnings.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ul>
      )}
      <div className="modal-actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!preview.changes.length} onClick={onApply}>
          Apply {rowCount}
        </button>
      </div>
    </dialog>
  );
}

export function useTrackerPreview(
  project: Project,
  onChange: (project: Project) => void,
  onNotice: (message: string) => void
) {
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => setPreview(null), [project]);
  const previewDialog = preview && (
    <ImportPreview
      preview={preview}
      onClose={() => setPreview(null)}
      onUseStatus={(useStatus) => {
        const next = previewTracker(preview.base, preview.sourceRows, useStatus);
        setPreview({
          ...preview,
          ...next,
          useStatus,
          warnings: [...preview.sourceWarnings, ...next.warnings],
        });
      }}
      onApply={() => {
        if (preview.base !== project) {
          setPreview(null);
          return;
        }
        let changed = preview.project;
        if (project.teamBase) {
          // File and report imports are snapshots. Record their changes as deltas
          // so a retry or a simultaneous cut on a different machine stays safe.
          for (const { id, before, after } of preview.changes) {
            if (before.cut === after.cut) continue;
            const prior = {
              ...changed,
              parts: changed.parts.map((p) => (p.id === id ? { ...p, cut: before.cut } : p)),
            };
            changed = setCutCount(prior, id, after.cut);
          }
        }
        onChange(changed);
        onNotice(`Imported ${preview.changes.length} tracker rows.`);
        setPreview(null);
      }}
    />
  );
  return { setPreview, previewDialog };
}
