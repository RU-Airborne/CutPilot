// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PartsPanel from './PartsPanel';
import StockFields from './StockFields';
import MaterialSplit from './MaterialSplit';
import { UnitsProvider, useUnits } from '../units';
import { updatePart } from '../model';
import demo from '../demo.json';
import type { Part } from '../types';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
function button(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) =>
      b.getAttribute('aria-label') === label ||
      b.querySelector('.gselect-word')?.textContent === label ||
      b.textContent?.trim() === label
  )!;
}
function click(label: string) {
  act(() => button(label).click());
}
function input(label: string, value: string) {
  act(() => {
    const el = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function fixture(): Part[] {
  return [
    {
      ...structuredClone(demo.parts[0]),
      id: 'one',
      name: 'Rib one',
      assemblyPath: 'Aircraft/Wing/Rib one',
      material: 'Balsa',
      stockThickness: 3.175,
      reviewed: true,
    },
    {
      ...structuredClone(demo.parts[0]),
      id: 'two',
      name: 'Rib two',
      assemblyPath: 'Aircraft/Tail/Rib two',
      material: 'Plywood',
      stockThickness: 6.35,
      reviewed: false,
    },
  ] as Part[];
}
it('deselects a selected row and keeps the unfiltered parts list free of a footer', () => {
  const select = vi.fn(),
    parts = fixture();
  act(() => root.render(<PartsPanel parts={parts} selected="two" onSelect={select} />));
  act(() => host.querySelector<HTMLButtonElement>('.part-row.selected')!.click());
  expect(select).toHaveBeenLastCalledWith('');
  expect(host.querySelector('.list-footer')).toBeNull();
});
it('keeps excluded parts selectable below all active assemblies and flat rows', () => {
  const [wing, tail] = fixture(),
    select = vi.fn();
  const parts = [{ ...wing, included: false }, tail];
  act(() => root.render(<PartsPanel parts={parts} selected="" onSelect={select} />));
  const names = () => [...host.querySelectorAll('.part-row b')].map((el) => el.textContent);
  expect(names()).toEqual(['Rib two', 'Rib one']);
  click('Flat list');
  expect(names()).toEqual(['Rib two', 'Rib one']);
  const excluded = host.querySelector<HTMLButtonElement>('.part-row.is-excluded')!;
  act(() => excluded.click());
  expect(select).toHaveBeenCalledWith('one');
  click('Filter parts by status');
  click('Excluded');
  expect(names()).toEqual(['Rib one']);
  expect(parts[0].id).toBe('one');
});

it('filters by material and sheet thickness and clears filters without changing selection', () => {
  const parts = fixture(),
    select = vi.fn();
  act(() => root.render(<PartsPanel parts={parts} selected="one" onSelect={select} />));
  expect(host.querySelectorAll('[aria-label^="Flat PDF preview"]')).toHaveLength(2);
  click('Filter by material');
  click('Plywood');
  expect(host.querySelectorAll('.part-row')).toHaveLength(1);
  expect(host.querySelector('.part-row')?.textContent).toContain('Rib two');
  click('Filter by material');
  click('Material');
  click('Filter by thickness');
  click('1/8″');
  expect(host.querySelector('.part-row')?.textContent).toContain('Rib one');
  expect(host.querySelector('.list-footer')?.textContent).toBe('Clear filters');
  click('Clear filters');
  expect(select).not.toHaveBeenCalled();
  expect(host.querySelectorAll('.part-row')).toHaveLength(2);
});
it('supports built-in and saved custom materials with independent fractional stock', () => {
  let current = fixture()[0];
  function Harness() {
    const [part, setPart] = useState(current);
    current = part;
    return (
      <StockFields part={part} materials={[]} onPatch={(patch) => setPart((p) => updatePart(p, patch))} />
    );
  }
  act(() => root.render(<Harness />));
  click('Material');
  click('Basswood');
  expect(current.material).toBe('Basswood');
  expect(current.reviewed).toBe(false);
  click('Sheet thickness');
  click('1/4″');
  expect(current.stockThickness).toBe(6.35);
  click('Material');
  click('Add custom material…');
  input('Custom material name', 'Birch ply');
  click('Add custom material');
  expect(current.material).toBe('Birch ply');
  expect(JSON.parse(localStorage.getItem('cutpilot-materials')!)).toContain('Birch ply');
  click('Sheet thickness');
  click('Custom…');
  input('Custom sheet thickness (in)', '5/32');
  click('Apply');
  expect(current.stockThickness).toBe(3.96875);
});
it('starts in imperial and persists an explicit metric preference', () => {
  function UnitControl() {
    const { units, setUnits } = useUnits();
    return <button onClick={() => setUnits('metric')}>{units}</button>;
  }
  act(() =>
    root.render(
      <UnitsProvider>
        <UnitControl />
      </UnitsProvider>
    )
  );
  expect(button('imperial')).toBeDefined();
  click('imperial');
  expect(localStorage.getItem('cutpilot-units')).toBe('metric');
  act(() => root.render(null));
  act(() =>
    root.render(
      <UnitsProvider>
        <UnitControl />
      </UnitsProvider>
    )
  );
  expect(button('metric')).toBeDefined();
});
it('allows a saved or custom material in the split dialog, keeping its menu interactive inside the modal', () => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  HTMLElement.prototype.showPopover = vi.fn();
  const onSplit = vi.fn(),
    p = fixture()[0];
  p.quantity = 6;
  p.mesh = { vertices: [], indices: [] };
  p.instances = [0, 1, 2].map((i) => ({ id: `copy-${i}`, assemblyPath: `Wing/Rib ${i}`, mesh: p.mesh }));
  localStorage.setItem('cutpilot-materials', JSON.stringify(['Foam']));
  act(() =>
    root.render(
      <MaterialSplit part={p} copies={2} siblings={[]} materials={[]} onSplit={onSplit} onClose={() => {}} />
    )
  );
  expect(host.querySelector('.split-assignments > p')?.textContent).toBe(
    'Select a part to assign it to the new material.'
  );
  expect(host.querySelector('.modal-actions')?.textContent).toBe('CancelSplit material');
  click('New material');
  expect(document.querySelector('.gselect-pop')?.parentElement).toBe(host.querySelector('dialog'));
  expect(button('Foam')).toBeDefined();
  click('Add custom material…');
  input('Custom material name', 'Birch ply');
  click('Add');
  const rows = host.querySelectorAll<HTMLButtonElement>('.placement-row');
  act(() => rows[0].click());
  expect(rows[0].textContent).toContain('Birch ply');
  expect(rows[1].textContent).toContain('Balsa');
  expect(host.querySelector('.split-assignments')?.textContent).toContain('4 required');
  expect(host.querySelector('.split-assignments')?.textContent).toContain('2 required');
  act(() => {
    rows[1].click();
    rows[2].click();
  });
  expect(button('Split material').disabled).toBe(true);
  expect(host.querySelector('.modal-actions [role="alert"]')?.textContent).toContain(
    'Leave at least one placement'
  );
  click('Clear selection');
  expect(host.querySelector('.modal-actions')?.textContent).toBe('CancelSplit material');
  expect(button('Split material').disabled).toBe(true);
  act(() => rows[0].click());
  click('Split material');
  expect(onSplit).toHaveBeenCalledWith(['copy-0'], 'Birch ply', 'Balsa');
  expect(JSON.parse(localStorage.getItem('cutpilot-materials')!)).toContain('Birch ply');
});

it('assigns both stocks on an unassigned part, preserves locked siblings and cancels without applying', () => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  HTMLElement.prototype.showPopover = vi.fn();
  const onSplit = vi.fn(),
    onClose = vi.fn();
  const p = {
    ...fixture()[0],
    material: '',
    quantity: 2,
    splitOrigin: 'rib',
    mesh: { vertices: [], indices: [] },
  };
  const instance = (id: string) => ({ id, assemblyPath: 'Wing/Rib', mesh: p.mesh });
  const part = { ...p, instances: [instance('a'), instance('c')] };
  const other = { ...p, id: 'other', material: 'Plywood', quantity: 1, instances: [instance('b')] };
  act(() =>
    root.render(
      <MaterialSplit
        part={part}
        copies={1}
        siblings={[other]}
        materials={['Plywood']}
        onSplit={onSplit}
        onClose={onClose}
      />
    )
  );
  click('Original material');
  click('Balsa');
  click('New material');
  expect(
    [...document.querySelectorAll('[role="option"]')].some((n) => n.textContent?.includes('Balsa'))
  ).toBe(false);
  click('Basswood');
  const rows = host.querySelectorAll<HTMLButtonElement>('.placement-row');
  expect(rows[1].disabled).toBe(true);
  act(() => {
    rows[1].click();
    rows[2].click();
  });
  expect(rows[0].textContent).toContain('Balsa');
  expect(rows[1].textContent).toContain('Plywood');
  expect(rows[2].textContent).toContain('Basswood');
  expect(button('Split material').disabled).toBe(false);
  click('Cancel');
  expect(onSplit).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(part.material).toBe('');
});

it('steps through the visible tree or flat list with buttons and shortcuts, stopping at either end', () => {
  const [a, b] = fixture();
  const parts = [
    a,
    b,
    { ...a, id: 'three', assemblyPath: 'Aircraft/Wing/Rib three', name: 'Rib three' },
    { ...b, id: 'four', included: false, name: 'Excluded rib' },
  ];
  function Harness() {
    const [selected, select] = useState('');
    return <PartsPanel parts={parts} selected={selected} onSelect={select} navigationHost={host} />;
  }
  act(() => root.render(<Harness />));
  const selected = () => host.querySelector('.part-row.selected b')?.textContent;
  const key = (key: string) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    });
  key('ArrowDown');
  expect(selected()).toBe('Rib one');
  expect(button('Previous part').disabled).toBe(true);
  click('Next part');
  expect(selected()).toBe('Rib three');
  expect(host.querySelector('.part-navigation span')?.textContent).toBe('2 of 4');
  const tail = [...host.querySelectorAll<HTMLButtonElement>('.assembly-row')].find((row) =>
    row.textContent?.includes('Tail')
  )!;
  act(() => tail.click());
  key('ArrowDown');
  expect(selected()).toBe('Excluded rib');
  expect(button('Next part').disabled).toBe(true);
  key('ArrowDown');
  expect(selected()).toBe('Excluded rib');
  click('Flat list');
  click('Previous part');
  key('ArrowUp');
  expect(selected()).toBe('Rib two');
  click('Filter by material');
  click('Balsa');
  key('ArrowDown');
  expect(selected()).toBe('Rib one');
  key('ArrowDown');
  expect(selected()).toBe('Rib three');
  expect(button('Next part').disabled).toBe(true);
});
it('reserves arrow keys for editing, menus and dialogs and ignores them while navigation is disabled', () => {
  const select = vi.fn(),
    parts = fixture();
  const render = (enabled: boolean) =>
    act(() =>
      root.render(
        <PartsPanel
          parts={parts}
          selected="one"
          onSelect={select}
          navigationHost={host}
          navigationEnabled={enabled}
        />
      )
    );
  const down = (target: EventTarget) =>
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
    });
  render(true);
  down(host.querySelector('input[type=search]')!);
  const dialog = document.createElement('dialog');
  dialog.open = true;
  host.appendChild(dialog);
  down(window);
  dialog.remove();
  click('Filter by material');
  down(window);
  click('Balsa');
  click('Clear filters');
  render(false);
  down(window);
  expect(select).not.toHaveBeenCalled();
  render(true);
  down(window);
  expect(select).toHaveBeenCalledExactlyOnceWith('two');
});
