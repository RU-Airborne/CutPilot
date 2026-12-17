import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Part } from '../types';
import { compatibleCutStock } from '../materialGroups';
import { materialColor } from '../materials';
import { stockThickness, thicknessLabel } from '../stock';
import { useUnits } from '../units';
import { GlassSelect } from './GlassSelect';

export default function MaterialMerge({
  part,
  siblings,
  linked,
  onMerge,
  onClose,
}: {
  part: Part;
  siblings: Part[];
  linked: boolean;
  onMerge: (ids: string[], keepId: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    { units } = useUnits();
  const groups = [part, ...siblings];
  const [ids, setIds] = useState(() => groups.map((p) => p.id)),
    [keepId, setKeepId] = useState(part.id);
  const keep = groups.find((p) => p.id === keepId) || part,
    chosen = groups.filter((p) => ids.includes(p.id));
  const required = chosen.reduce((n, p) => n + p.quantity, 0),
    cuts = chosen.filter((p) => compatibleCutStock(keep, p)).reduce((n, p) => n + p.cut, 0);
  const archived = chosen.reduce((n, p) => n + p.cut, 0) - cuts;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal material-merge"
      onCancel={onClose}
      aria-labelledby="material-merge-title"
    >
      <div className="settings-heading">
        <h2 id="material-merge-title">Merge material groups</h2>
        <button className="icon-button" onClick={onClose} aria-label="Close material merge">
          <X size={17} />
        </button>
      </div>
      <p className="dialog-context">{part.name}</p>
      <label className="merge-stock">
        Stock to keep
        <GlassSelect
          ariaLabel="Stock to keep"
          value={keepId}
          options={groups.map((p) => ({
            value: p.id,
            label: `${p.material || 'Material not set'} · ${thicknessLabel(stockThickness(p), units)}`,
            color: materialColor(p.material),
          }))}
          onChange={(id) => {
            setKeepId(id);
            setIds((old) => (old.includes(id) ? old : [...old, id]));
          }}
        />
      </label>
      <table className="material-groups-table">
        <thead>
          <tr>
            <th>Material</th>
            <th>Thickness</th>
            <th>Required</th>
            <th>Cut</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((p) => (
            <tr key={p.id}>
              <td>
                <label>
                  <input
                    type="checkbox"
                    aria-label={`Merge ${p.material} group`}
                    checked={ids.includes(p.id)}
                    disabled={p.id === keepId}
                    onChange={(e) =>
                      setIds((old) => (e.target.checked ? [...old, p.id] : old.filter((id) => id !== p.id)))
                    }
                  />
                  <i className="material-dot" style={{ background: materialColor(p.material) }} />
                  {p.material || 'Material not set'}
                </label>
              </td>
              <td>{thicknessLabel(stockThickness(p), units)}</td>
              <td>{p.quantity}</td>
              <td>{p.cut}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="merge-result" aria-live="polite">
        <strong>
          {required} required · {keep.spare ?? 0} spare · {cuts} cut
        </strong>
        <p>The merged group uses the selected stock and spare amount. Review it before cutting.</p>
        {archived > 0 && (
          <p>
            {archived} {archived === 1 ? 'cut piece uses' : 'cut pieces use'} different stock or grain. These
            cuts stay in History.
          </p>
        )}
        {linked && (
          <p>
            Upload the part list to add the merged group to your tracker. Previous rows stay in the sheet.
          </p>
        )}
      </div>
      <div className="modal-actions">
        <button onClick={onClose}>Cancel</button>
        <button
          className="primary"
          disabled={chosen.length < 2 || required + (keep.spare ?? 0) > 100000 || cuts > 100000}
          onClick={() => onMerge(ids, keepId)}
        >
          Merge groups
        </button>
      </div>
    </dialog>
  );
}
