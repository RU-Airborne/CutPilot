import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { GlassSelect } from './GlassSelect';
import type { Part } from '../types';
import { parseThickness, stockMismatch, thicknessLabel, thicknessPresets } from '../stock';
import { measurement, unitLabel, useUnits } from '../units';
import { materialColor, materialOptions, savedMaterials, saveMaterial, stockKey } from '../materials';

export default function StockFields({
  part,
  materials,
  onPatch,
}: {
  part: Part;
  materials: string[];
  onPatch: (patch: Partial<Part>) => void;
}) {
  const { units } = useUnits();
  const [library, setLibrary] = useState(savedMaterials),
    [adding, setAdding] = useState(false),
    [name, setName] = useState('');
  const [custom, setCustom] = useState(false),
    [draft, setDraft] = useState(''),
    [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setAdding(false);
    setName('');
    setCustom(false);
    setInvalid(false);
  }, [part.id, units]);
  const known = materialOptions([...library, ...materials, part.material]);
  function addMaterial() {
    const value = name.trim().slice(0, 100);
    if (!value) return;
    const chosen = known.get(stockKey(value)) || value;
    setLibrary(saveMaterial(chosen));
    onPatch({ material: chosen });
    setAdding(false);
    setName('');
  }
  const choices = thicknessPresets(units);
  const current = part.stockThickness == null ? 'cad' : String(part.stockThickness);
  if (current !== 'cad' && !choices.some((c) => c.value === current))
    choices.push({ value: current, label: thicknessLabel(part.stockThickness!, units) });
  function applyThickness() {
    const value = parseThickness(draft, units);
    if (value === null) {
      setInvalid(true);
      return;
    }
    onPatch({ stockThickness: value });
    setCustom(false);
    setInvalid(false);
  }
  return (
    <>
      <div className="field-pair stock-fields">
        <label>
          Material
          <GlassSelect
            ariaLabel="Material"
            value={stockKey(part.material)}
            options={[
              { value: '', label: 'Choose material…' },
              ...[...known].map(([value, label]) => ({ value, label, color: materialColor(label) })),
              { value: '__add', label: 'Add custom material…', separatorBefore: true },
            ]}
            onChange={(value) => {
              if (value === '__add') {
                setAdding(true);
                setName('');
              } else onPatch({ material: known.get(value) || '' });
            }}
          />
        </label>
        <label>
          Sheet thickness
          <GlassSelect
            ariaLabel="Sheet thickness"
            value={custom ? 'custom' : current}
            options={[
              { value: 'cad', label: `CAD · ${thicknessLabel(part.thickness, units)}` },
              ...choices,
              { value: 'custom', label: 'Custom…', separatorBefore: true },
            ]}
            onChange={(value) => {
              setInvalid(false);
              if (value === 'custom') {
                setCustom(true);
                setDraft('');
              } else {
                setCustom(false);
                onPatch({ stockThickness: value === 'cad' ? null : Number(value) });
              }
            }}
          />
        </label>
      </div>
      {adding && (
        <div className="inline-entry">
          <input
            autoFocus
            aria-label="Custom material name"
            placeholder="Material name"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addMaterial();
              if (e.key === 'Escape') setAdding(false);
            }}
          />
          <button aria-label="Add custom material" disabled={!name.trim()} onClick={addMaterial}>
            <Plus size={14} />
            Add
          </button>
          <button aria-label="Cancel custom material" onClick={() => setAdding(false)}>
            <X size={13} />
          </button>
        </div>
      )}
      {custom && (
        <div className="inline-entry">
          <input
            autoFocus
            aria-label={`Custom sheet thickness (${unitLabel(units)})`}
            aria-invalid={invalid}
            placeholder={units === 'imperial' ? '1/8 or 0.125' : '3.175'}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setInvalid(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyThickness();
              if (e.key === 'Escape') setCustom(false);
            }}
          />
          <span>{unitLabel(units)}</span>
          <button onClick={applyThickness}>Apply</button>
          <button aria-label="Cancel custom thickness" onClick={() => setCustom(false)}>
            <X size={13} />
          </button>
        </div>
      )}
      {invalid && (
        <span className="field-warning" role="alert">
          Enter a positive thickness up to {measurement(1000, units)}.
        </span>
      )}
      {stockMismatch(part) && (
        <span className="field-warning">
          CAD thickness is {thicknessLabel(part.thickness, units)}. Check fit before cutting with this stock.
        </span>
      )}
    </>
  );
}
