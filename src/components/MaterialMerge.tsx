import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LockKeyhole, X } from 'lucide-react';
import type { Part } from '../types';
import { mergeTotals } from '../materialGroups';
import { materialPalette, placements } from '../materialView';
import { stockThickness, thicknessLabel } from '../stock';
import { grainDirection } from '../grain';
import { useUnits } from '../units';
import { GlassSelect } from './GlassSelect';
import Viewer from './Viewer';

export default function MaterialMerge({
  part,
  parts,
  siblings,
  linked,
  onMerge,
  onClose,
}: {
  part: Part;
  parts?: Part[];
  siblings: Part[];
  linked: boolean;
  onMerge: (ids: string[], keepId: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    { units } = useUnits();
  const groups = useMemo(() => [part, ...siblings], [part, siblings]);
  const model = parts ?? groups;
  const color = useMemo(() => materialPalette(model.map((p) => p.material)), [model]);
  const rows = useMemo(() => placements(groups), [groups]);
  const [ids, setIds] = useState(() => groups.map((p) => p.id)),
    [keepId, setKeepId] = useState(part.id),
    [hover, setHover] = useState('');
  const keep = groups.find((p) => p.id === keepId) || part,
    chosen = groups.filter((p) => ids.includes(p.id));
  const { quantity, spare, cut, archived } = mergeTotals(chosen, keep);
  const error =
    chosen.length < 2
      ? 'Choose at least two groups to merge.'
      : chosen.some((p) => p.sourceStale)
        ? 'Refresh the selected parts before merging.'
        : chosen.some((p) => p.previousCut)
          ? 'Compare previous cuts before merging.'
          : quantity + spare > 100000 || cut > 100000
            ? 'The merged group exceeds 100,000 pieces.'
            : '';
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const name = (p: Part) => p.material.trim() || 'Unassigned';
  const stock = (p: Part) => name(p) + ' · ' + thicknessLabel(stockThickness(p), units);
  const groupFor = (id: string) => rows.find((row) => row.id === id)?.part.id;
  const hotGroup = groupFor(hover);
  function toggle(id: string | undefined) {
    if (!id || id === keep.id) return;
    setIds((old) => (old.includes(id) ? old.filter((v) => v !== id) : [...old, id]));
  }
  const pins = rows.map(({ id, number, part: owner }) => {
    const included = ids.includes(owner.id);
    const display = included ? keep : owner;
    return {
      id,
      number,
      label: name(display),
      color: color(display.material),
      locked: owner.id === keep.id,
      checked: included,
      dimmed: !included,
      highlighted: hotGroup === owner.id,
    };
  });
  const entries = groups.map((p) => ({ p, members: rows.filter((r) => r.part.id === p.id) }));
  return (
    <dialog
      ref={dialog}
      className="modal material-editor material-merge"
      onCancel={onClose}
      aria-labelledby="material-merge-title"
    >
      <div className="settings-heading">
        <div>
          <h2 id="material-merge-title">Merge material groups</h2>
          <span>
            {part.name} · {groups.length} groups
          </span>
        </div>
        <button onClick={onClose} aria-label="Close material merge">
          <X size={16} />
        </button>
      </div>
      <div className="split-content">
        <Viewer
          parts={model}
          selected={part.id}
          modelName={part.name}
          onSelect={() => {}}
          focusRequest={0}
          theme={document.documentElement.dataset.theme ?? 'dark'}
          preview={{ pins, hover, onHover: setHover, toggle: (id) => toggle(groupFor(id)) }}
        />
        <div className="split-assignments">
          <div className="allocation">
            <div>
              <strong>Stock to keep</strong>
            </div>
            <GlassSelect
              ariaLabel="Stock to keep"
              value={keep.id}
              options={entries.map(({ p, members }) => ({
                value: p.id,
                label:
                  stock(p) +
                  (members.length
                    ? ' · #' + members[0].number + (members.length > 1 ? ' +' + (members.length - 1) : '')
                    : ''),
                color: color(p.material),
              }))}
              onChange={(id) => {
                setKeepId(id);
                setIds((old) => (old.includes(id) ? old : [...old, id]));
              }}
            />
          </div>
          <div className="placement-heading">
            <strong>Groups to merge</strong>
            <span>
              {chosen.length} of {groups.length}
            </span>
          </div>
          <p>Select a part or row to include its entire group.</p>
          <div className="merge-choices">
            {entries.map(({ p, members }) => {
              const kept = p.id === keep.id;
              const { label, angle } = grainDirection(p);
              const focus = () => setHover(members[0]?.id ?? '');
              return (
                <label
                  key={p.id}
                  className={'merge-choice' + (hotGroup === p.id ? ' hot' : '') + (kept ? ' kept' : '')}
                  style={{ '--stock': color(p.material) } as CSSProperties}
                  onPointerEnter={focus}
                  onPointerLeave={() => setHover('')}
                  onFocus={focus}
                  onBlur={() => setHover('')}
                >
                  <input
                    type="checkbox"
                    aria-label={'Merge ' + name(p) + ' group'}
                    checked={ids.includes(p.id)}
                    disabled={kept}
                    onChange={() => toggle(p.id)}
                  />
                  <span className="merge-details">
                    <strong>
                      <i className="material-dot" style={{ background: color(p.material) }} />
                      {stock(p)}
                    </strong>
                    <small>
                      {label}
                      {angle !== null ? ' · ' + angle + '°' : ''} · {p.quantity} required · {p.cut} cut
                    </small>
                    <span className="merge-numbers">
                      {members.map((r) => (
                        <b key={r.id} title={r.path}>
                          {r.number}
                        </b>
                      ))}
                    </span>
                  </span>
                  {kept && (
                    <span className="kept-stock">
                      <LockKeyhole size={12} />
                      Keeping
                    </span>
                  )}
                </label>
              );
            })}
          </div>
          <div className="merge-result" aria-live="polite">
            <strong>After merge · {name(keep)}</strong>
            <div>
              {quantity} required · {spare} spare · {cut} cut
            </div>
            {archived > 0 && (
              <p className="merge-warning">
                {archived} {archived === 1 ? 'cut stays' : 'cuts stay'} in History because the stock or grain
                differs.
              </p>
            )}
            {linked && (
              <p>
                Upload the part list to add the merged group to your tracker. Previous rows stay in the sheet.
              </p>
            )}
          </div>
        </div>
      </div>
      <div className="modal-actions">
        {error && (
          <div>
            <span role="alert">{error}</span>
          </div>
        )}
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!!error} onClick={() => onMerge(ids, keep.id)}>
          Merge groups
        </button>
      </div>
    </dialog>
  );
}
