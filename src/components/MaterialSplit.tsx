import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Check, LockKeyhole, X } from 'lucide-react';
import type { Part } from '../types';
import { stockThickness, thicknessLabel } from '../stock';
import { materialOptions, savedMaterials, saveMaterial, stockKey } from '../materials';
import { materialPalette, placements } from '../materialView';
import { measurement, useUnits } from '../units';
import { GlassSelect } from './GlassSelect';
import Viewer from './Viewer';

export default function MaterialSplit({
  part,
  parts,
  siblings,
  copies,
  materials,
  onSplit,
  onClose,
}: {
  part: Part;
  parts?: Part[];
  siblings: Part[];
  copies: number;
  materials: string[];
  onSplit: (ids: string[], material: string, original?: string) => void;
  onClose: () => void;
}) {
  const { units } = useUnits();
  const dialog = useRef<HTMLDialogElement>(null),
    [chosen, setChosen] = useState<string[]>([]),
    [original, setOriginal] = useState(part.material.trim()),
    [material, setMaterial] = useState(''),
    [hover, setHover] = useState('');
  const [library, setLibrary] = useState(savedMaterials),
    [adding, setAdding] = useState<'original' | 'new'>(),
    [custom, setCustom] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const family = useMemo(() => [part, ...siblings], [part, siblings]);
  const rows = useMemo(() => placements(family), [family]);
  const options = materialOptions([...library, ...materials, part.material]);
  const color = materialPalette([...materials, original, material, ...siblings.map((p) => p.material)]);
  function select(group: 'original' | 'new', value: string) {
    setCustom('');
    if (value === '__add') {
      setAdding(group);
      return;
    }
    setAdding(undefined);
    if (group === 'original') setOriginal(value);
    else setMaterial(value);
  }
  const customValid =
    custom.trim() && stockKey(custom) !== stockKey(adding === 'original' ? material : original);
  function addMaterial() {
    if (!customValid || !adding) return;
    const value = options.get(stockKey(custom)) || custom.trim();
    setLibrary(saveMaterial(value));
    select(adding, value);
  }
  const moved = chosen.length * copies;
  const remaining = part.quantity - moved;
  const error =
    chosen.length > 0 && (chosen.length >= (part.instances?.length ?? 0) || remaining < 1)
      ? 'Leave at least one placement and one required piece in the original group.'
      : '';
  const valid =
    !!chosen.length && !error && !!material && !adding && stockKey(original) !== stockKey(material);
  function toggle(id: string) {
    if (!part.instances?.some((i) => i.id === id)) return;
    setChosen((old) => (old.includes(id) ? old.filter((v) => v !== id) : [...old, id]));
  }
  const pins = rows.map(({ id, number, part: owner }) => {
    const locked = owner.id !== part.id;
    const checked = chosen.includes(id);
    const stock = locked ? owner.material : checked ? material : original;
    return {
      id,
      number,
      locked,
      checked,
      label: stock.trim() || (checked ? 'New material' : 'Unassigned'),
      color: checked && !material ? 'var(--material-2)' : color(stock),
    };
  });
  function selector(group: 'original' | 'new') {
    const first = group === 'original',
      value = first ? original : material;
    const label = first ? 'Original material' : 'New material';
    return (
      <div className="allocation">
        <div>
          <strong>{label}</strong>
          <span>{first ? (error ? '—' : remaining) : moved} required</span>
        </div>
        {first && part.material.trim() ? (
          <div className="assigned-stock">
            <i style={{ background: color(original) }} />
            {original}
          </div>
        ) : (
          <GlassSelect
            ariaLabel={label}
            value={value}
            onChange={(v) => select(group, v)}
            options={[
              { value: '', label: first ? 'Unassigned' : 'Choose material…' },
              ...[...options.values()]
                .filter((m) => stockKey(m) !== stockKey(first ? material : original))
                .map((v) => ({ value: v, label: v, color: color(v) })),
              { value: '__add', label: 'Add custom material…', separatorBefore: true },
            ]}
          />
        )}
        {adding === group && (
          <div className="inline-entry">
            <input
              autoFocus
              aria-label="Custom material name"
              maxLength={100}
              placeholder="Material name"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addMaterial();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setAdding(undefined);
                }
              }}
            />
            <button disabled={!customValid} onClick={addMaterial}>
              Add
            </button>
            <button aria-label="Cancel custom material" onClick={() => setAdding(undefined)}>
              <X size={13} />
            </button>
          </div>
        )}
      </div>
    );
  }
  return (
    <dialog
      ref={dialog}
      className="modal material-editor material-split"
      onCancel={onClose}
      aria-labelledby="material-split-title"
    >
      <div className="settings-heading">
        <div>
          <h2 id="material-split-title">Split by material</h2>
          <span>
            {part.name} · {thicknessLabel(stockThickness(part), units)}
            {copies > 1 ? ' · ' + copies + ' copies' : ''}
          </span>
        </div>
        <button onClick={onClose} aria-label="Close material split">
          <X size={16} />
        </button>
      </div>
      <div className="split-content">
        <Viewer
          parts={parts ?? family}
          selected={part.id}
          modelName={part.name}
          onSelect={() => {}}
          focusRequest={0}
          theme={document.documentElement.dataset.theme ?? 'dark'}
          preview={{ pins, hover, onHover: setHover, toggle }}
        />
        <div className="split-assignments">
          {selector('original')}
          {selector('new')}
          <div className="placement-heading">
            <strong>Placements</strong>
            <button onClick={() => setChosen([])} disabled={!chosen.length}>
              Clear selection
            </button>
          </div>
          <p>Select a part to assign it to the new material.</p>
          <div className="occurrence-choices" aria-label="Material assignments">
            {rows.map(({ id, path, axis, position }, i) => {
              const pin = pins[i];
              return (
                <button
                  key={id}
                  disabled={pin.locked}
                  style={{ '--stock': pin.color } as CSSProperties}
                  className={'placement-row' + (hover === id ? ' hot' : '')}
                  aria-pressed={pin.checked}
                  aria-label={
                    'Placement ' +
                    pin.number +
                    ', ' +
                    path +
                    ', ' +
                    pin.label +
                    (pin.locked ? ', existing group' : '')
                  }
                  onClick={() => toggle(id)}
                  onPointerEnter={() => setHover(id)}
                  onPointerLeave={() => setHover('')}
                  onFocus={() => setHover(id)}
                  onBlur={() => setHover('')}
                >
                  <b>{pin.number}</b>
                  <span title={path}>
                    <strong>{path}</strong>
                    <small>
                      {axis} {measurement(position, units)}
                    </small>
                  </span>
                  <span className="placement-stock" title={pin.label}>
                    {pin.label}
                  </span>
                  {pin.locked ? (
                    <LockKeyhole size={14} aria-label="Existing group" />
                  ) : (
                    <i>{pin.checked && <Check size={13} />}</i>
                  )}
                </button>
              );
            })}
          </div>
          {siblings.length > 0 && <p>Locked placements belong to other material groups.</p>}
        </div>
      </div>
      <div className="modal-actions">
        {error && (
          <div>
            <span role="alert">{error}</span>
          </div>
        )}
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!valid} onClick={() => onSplit(chosen, material, original)}>
          Split material
        </button>
      </div>
    </dialog>
  );
}
