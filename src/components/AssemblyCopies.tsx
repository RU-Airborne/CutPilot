import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { progress } from '../model';
import { setAssemblyCopies } from '../quantities';
import type { Project } from '../types';

export default function AssemblyCopies({
  project,
  onApply,
  onClose,
}: {
  project: Project;
  onApply: (next: Project) => void;
  onClose: () => void;
}) {
  const model = /\.sldprt$/i.test(project.gitSource?.assembly ?? project.source) ? 'part' : 'assembly';
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(String(project.assemblyCopies ?? 1));
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    input.current?.select();
    return () => element.close();
  }, []);

  const count = Number(value);
  let next: Project | undefined,
    error = '';
  try {
    next = setAssemblyCopies(project, count);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const totals = next && progress(next.parts);
  const step = (delta: number) => setValue(String(Math.max(1, Math.min(1000, Math.trunc(count) + delta))));

  return (
    <dialog className="modal copies-dialog" ref={dialog} aria-labelledby="copies-title" onCancel={onClose}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (next && next !== project) onApply(next);
        }}
      >
        <h2 id="copies-title">{model === 'part' ? 'Part copies' : 'Assembly copies'}</h2>
        <div className="copies-name" title={project.name}>
          {project.name}
        </div>
        <div className="copies-row">
          <label htmlFor="copies-count">Number of sets</label>
          <div className="copies-stepper">
            <button
              type="button"
              aria-label={'Decrease ' + model + ' copies'}
              disabled={count <= 1}
              onClick={() => step(-1)}
            >
              <Minus size={16} />
            </button>
            <input
              id="copies-count"
              ref={input}
              type="number"
              min={1}
              max={1000}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={!!error}
              aria-describedby="copies-preview"
            />
            <button
              type="button"
              aria-label={'Increase ' + model + ' copies'}
              disabled={count >= 1000}
              onClick={() => step(1)}
            >
              <Plus size={16} />
            </button>
          </div>
        </div>
        <div id="copies-preview" aria-live="polite">
          {totals ? (
            <>
              <span>
                <b>{totals.total.toLocaleString()}</b> total {totals.total === 1 ? 'piece' : 'pieces'}
              </span>
              <span>
                <b>{totals.remaining.toLocaleString()}</b> left to cut
              </span>
            </>
          ) : (
            <span role="alert">{error}</span>
          )}
        </div>
        <p>
          {project.googleSheet && 'Required quantities will sync to Google Sheets. '}
          Spares and completed cuts stay the same.
        </p>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!next || next === project}>
            Apply
          </button>
        </div>
      </form>
    </dialog>
  );
}
