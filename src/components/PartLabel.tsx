import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import type { Part } from '../types';
import { validLabel } from '../partLabel';

export default function PartLabel({
  part,
  linked,
  onSave,
}: {
  part: Part;
  linked: boolean;
  onSave: (name: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className="inspector-name">
        <h2 title={part.name}>{part.name}</h2>
        <button
          aria-label="Rename part"
          title="Rename part and raster label"
          onClick={() => setEditing(true)}
        >
          <Pencil size={14} />
        </button>
        <span title={part.assemblyPath}>{part.assemblyPath}</span>
      </div>
      {editing && (
        <RenameDialog initial={part.name} linked={linked} onSave={onSave} onClose={() => setEditing(false)} />
      )}
    </>
  );
}

function RenameDialog({
  initial,
  linked,
  onSave,
  onClose,
}: {
  initial: string;
  linked: boolean;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(initial);
  const name = draft.trim(),
    valid = validLabel(name);
  useEffect(() => {
    dialog.current?.showModal();
    input.current?.select();
  }, []);
  return (
    <dialog ref={dialog} className="modal rename-dialog" aria-labelledby="rename-title" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          if (name !== initial) onSave(name);
          dialog.current?.close();
        }}
      >
        <h2 id="rename-title">Rename part</h2>
        <label>
          Part name and raster label
          <input
            ref={input}
            maxLength={70}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={!valid}
            aria-describedby="rename-hint"
            spellCheck={false}
          />
        </label>
        <p id="rename-hint" aria-live="polite">
          {!valid
            ? 'Enter a valid Windows filename without the .pdf extension.'
            : linked
              ? 'This updates the PDF filename and raster label. The name syncs with the shared tracker.'
              : 'This updates the PDF filename and raster label. The CAD file keeps its original name.'}
        </p>
        <div className="modal-actions">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button className="primary" disabled={!valid}>
            Save name
          </button>
        </div>
      </form>
    </dialog>
  );
}
