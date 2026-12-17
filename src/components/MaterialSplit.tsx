import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Part } from '../types';
import { materialPresets } from '../stock';
import { materialColor, savedMaterials, saveMaterial } from '../materials';
import { GlassSelect } from './GlassSelect';

export default function MaterialSplit({
  part,
  materials,
  onSplit,
  onClose,
}: {
  part: Part;
  materials: string[];
  onSplit: (ids: string[], material: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [chosen, setChosen] = useState<string[]>([]),
    [material, setMaterial] = useState('');
  const [library, setLibrary] = useState(savedMaterials),
    [adding, setAdding] = useState(false),
    [custom, setCustom] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const options = [
    ...new Map(
      [...materialPresets, ...library, ...materials]
        .filter((m) => m.trim() && m.trim().toLowerCase() !== part.material.trim().toLowerCase())
        .map((m) => [m.trim().toLowerCase(), m.trim()])
    ).values(),
  ];
  const customValid = custom.trim() && custom.trim().toLowerCase() !== part.material.trim().toLowerCase();
  function addMaterial() {
    if (!customValid) return;
    const value = options.find((m) => m.toLowerCase() === custom.trim().toLowerCase()) || custom.trim();
    setLibrary(saveMaterial(value));
    setMaterial(value);
    setAdding(false);
    setCustom('');
  }
  const valid =
    chosen.length > 0 &&
    chosen.length < (part.instances?.length || 0) &&
    chosen.length < part.quantity &&
    !!material;
  return (
    <dialog
      ref={dialog}
      className="modal material-split"
      onCancel={onClose}
      aria-labelledby="material-split-title"
    >
      <div className="settings-heading">
        <h2 id="material-split-title">Split by material</h2>
        <button onClick={onClose} aria-label="Close material split">
          <X size={16} />
        </button>
      </div>
      <label>
        New material
        <GlassSelect
          ariaLabel="New material"
          value={material}
          onChange={(value) => {
            if (value === '__add') setAdding(true);
            else {
              setMaterial(value);
              setAdding(false);
            }
          }}
          options={[
            { value: '', label: 'Choose material…' },
            ...options.map((value) => ({ value, label: value, color: materialColor(value) })),
            { value: '__add', label: 'Add custom material…', separatorBefore: true },
          ]}
        />
      </label>
      {adding && (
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
              if (e.key === 'Escape') setAdding(false);
            }}
          />
          <button disabled={!customValid} onClick={addMaterial}>
            Add
          </button>
          <button aria-label="Cancel custom material" onClick={() => setAdding(false)}>
            <X size={13} />
          </button>
        </div>
      )}
      <div className="occurrence-choices">
        {part.instances?.map((instance, index) => (
          <label key={instance.id}>
            <input
              type="checkbox"
              checked={chosen.includes(instance.id)}
              onChange={(e) =>
                setChosen((old) =>
                  e.target.checked ? [...old, instance.id] : old.filter((id) => id !== instance.id)
                )
              }
            />
            <span>
              <strong>Occurrence {index + 1}</strong>
              <small>{instance.assemblyPath}</small>
            </span>
          </label>
        ))}
      </div>
      <p>{chosen.length} required in the new material. Completed cuts stay with the original material.</p>
      <div className="modal-actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!valid} onClick={() => onSplit(chosen, material)}>
          Split material
        </button>
      </div>
    </dialog>
  );
}
