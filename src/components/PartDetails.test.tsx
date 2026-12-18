// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PartDetails from './PartDetails';
import TrackerEntry from './TrackerEntry';
import demo from '../demo.json';
import type { Part } from '../types';
import { splitMaterial } from '../quantities';
import { progressSegments } from '../model';
import type { Project } from '../types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: Root;
const onCut = vi.fn();
const part = () => ({ ...structuredClone(demo.parts[0]), cut: 1 }) as Part;
const input = () => host.querySelector<HTMLInputElement>('[aria-label="Pieces cut"]')!;
function render(p: Part) {
  act(() =>
    root.render(
      <TrackerEntry
        key={p.id}
        part={p}
        waitingForCad={false}
        onReview={() => {}}
        onCut={onCut}
        onComment={() => {}}
        onClose={() => {}}
      />
    )
  );
}
function typeCount(value: string) {
  act(() => {
    input().focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  onCut.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
});

it('renames through a modal, validates the filename and discards cancelled edits', () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  const onPatch = vi.fn(),
    p = part();
  act(() =>
    root.render(
      <PartDetails part={p} onTrack={() => {}} onPatch={onPatch} onExport={() => {}} busy={false} />
    )
  );
  const click = (selector: string) => act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  const open = () => click('[aria-label="Rename part"]');
  const field = () => host.querySelector<HTMLInputElement>('.rename-dialog input')!;
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), value);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  open();
  expect(host.querySelector('dialog[open]')).not.toBeNull();
  expect(field().value).toBe(p.name);
  type('Rib/A');
  expect(host.querySelector<HTMLButtonElement>('.rename-dialog .primary')!.disabled).toBe(true);
  click('.rename-dialog [type="button"]');
  expect(onPatch).not.toHaveBeenCalled();
  expect(host.querySelector('dialog')).toBeNull();
  open();
  expect(field().value).toBe(p.name);
  type('  Rib A  ');
  click('.rename-dialog .primary');
  expect(onPatch).toHaveBeenCalledWith({ name: 'Rib A' });
  expect(host.querySelector('dialog')).toBeNull();
});

it('shows completion colour only after required and spare pieces are cut', () => {
  const p = { ...part(), quantity: 3, spare: 2, cut: 3 };
  render(p);
  expect(host.querySelector('.cut-control.is-complete')).toBeNull();
  expect(host.querySelector('.cut-counter')?.textContent).toContain('/ 5');
  expect(host.querySelector('.cut-progress')?.getAttribute('aria-valuenow')).toBe('3');
  expect(host.querySelector('.cut-progress')?.getAttribute('aria-valuemax')).toBe('5');
  render({ ...p, cut: 5 });
  expect(host.querySelector('.cut-control.is-complete')).not.toBeNull();
});

it('retains the actual cut progress when a part is excluded, without adding it to the assembly totals', () => {
  const p = { ...part(), quantity: 2, spare: 0, cut: 2, included: false };
  render(p);
  expect(host.querySelector('.cut-progress')?.getAttribute('aria-valuenow')).toBe('2');
  expect(host.querySelector('.cut-progress i')?.getAttribute('style')).toContain('width: 100%');
  expect(progressSegments([p])).toEqual({ cut: 0, reviewed: 0, partial: 0, remaining: 0 });
  render({ ...p, cut: 1 });
  expect(host.querySelector('.cut-progress i')?.getAttribute('style')).toContain('width: 50%');
  expect(host.querySelector('.cut-progress.is-complete')).toBeNull();
});

it('keeps a typed cut quantity when another operator updates the shared count', () => {
  const p = part();
  render(p);
  typeCount('12');
  render({ ...p, cut: 3 });
  expect(input().value).toBe('12');
  act(() => input().blur());
  expect(onCut).toHaveBeenCalledExactlyOnceWith(12);
});
it('refreshes an untouched focused counter without posting the old count on blur', () => {
  const p = part();
  render(p);
  act(() => input().focus());
  render({ ...p, cut: 3 });
  expect(input().value).toBe('3');
  act(() => input().blur());
  expect(onCut).not.toHaveBeenCalled();
});
it('Escape discards an edit and shows the latest shared count', () => {
  const p = part();
  render(p);
  typeCount('12');
  render({ ...p, cut: 3 });
  act(() => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(input().value).toBe('3');
  expect(onCut).not.toHaveBeenCalled();
});
it('a rejected quantity returns to the current count', () => {
  const p = part();
  render(p);
  typeCount('-1');
  render({ ...p, cut: 3 });
  act(() => input().blur());
  expect(input().value).toBe('3');
  expect(onCut).not.toHaveBeenCalled();
});
it('a draft cannot follow selection into a different part', () => {
  render(part());
  typeCount('12');
  render({ ...part(), id: 'other-part', cut: 4 });
  expect(input().value).toBe('4');
  act(() => input().blur());
  expect(onCut).not.toHaveBeenCalled();
});
it('the increment button continues from a quantity committed with Enter', () => {
  const p = part();
  render(p);
  typeCount('5');
  act(() => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(onCut).toHaveBeenLastCalledWith(5);
  render({ ...p, cut: 5 });
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Increase cut quantity"]')!.click());
  expect(onCut).toHaveBeenLastCalledWith(6);
});

it('offers merge for a one-occurrence material group and submits only the selected groups', () => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
    },
  });
  const p = structuredClone(demo) as Project;
  p.parts = [
    {
      ...part(),
      id: 'original',
      material: 'Balsa',
      quantity: 2,
      instances: [0, 1].map((i) => ({
        id: String(i),
        assemblyPath: `Plane/Rib-${i}`,
        mesh: { vertices: [], indices: [] },
      })),
    },
  ];
  const split = splitMaterial(p, 'original', ['1'], 'Plywood', 'ply'),
    onMerge = vi.fn();
  act(() =>
    root.render(
      <PartDetails
        part={split.parts[1]}
        siblings={[split.parts[0]]}
        onTrack={() => {}}
        onPatch={() => {}}
        onSplit={() => {}}
        onMerge={onMerge}
        onExport={() => {}}
        busy={false}
      />
    )
  );
  expect(host.textContent).not.toContain('Split by material…');
  act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Merge groups…')!.click());
  const submit = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Merge groups')!;
  const checkbox = host.querySelector<HTMLInputElement>('[aria-label="Merge Balsa group"]')!;
  act(() => checkbox.click());
  expect(submit().disabled).toBe(true);
  act(() => checkbox.click());
  expect(submit().disabled).toBe(false);
  act(() => submit().click());
  expect(onMerge).toHaveBeenCalledExactlyOnceWith(['ply', 'original'], 'ply');
});

it('places Split by material directly below the stock selectors', () => {
  const rib = {
    ...part(),
    quantity: 2,
    instances: [0, 1].map((i) => ({ id: String(i), assemblyPath: 'Wing/Rib', mesh: part().mesh })),
  };
  act(() =>
    root.render(
      <PartDetails
        part={rib}
        onTrack={() => {}}
        onPatch={() => {}}
        onSplit={() => {}}
        onExport={() => {}}
        busy={false}
      />
    )
  );
  expect(host.querySelector('.stock-fields + .material-group-actions button')?.textContent).toBe(
    'Split by material…'
  );
});
