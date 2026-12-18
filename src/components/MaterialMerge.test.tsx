// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import MaterialMerge from './MaterialMerge';
import type { MaterialPreview } from '../materialView';
import type { Part } from '../types';
import demo from '../demo.json';

vi.mock('./Viewer', () => ({
  default: ({ preview }: { preview: MaterialPreview }) => (
    <section>
      {preview.pins.map((pin) => (
        <button
          key={pin.id}
          data-placement={pin.id}
          disabled={pin.locked}
          aria-pressed={pin.checked}
          onClick={() => preview.toggle(pin.id)}
        >
          {pin.label}
        </button>
      ))}
    </section>
  ),
}));

it('previews all placements, changes the kept stock and respects the selected groups', () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'),
    root = createRoot(host);
  document.body.append(host);
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const make = (material: string, ids: string[], cut: number, spare: number): Part => ({
    ...(structuredClone(demo.parts[0]) as Part),
    id: material,
    material,
    stockThickness: 3.175,
    quantity: ids.length,
    cut,
    spare,
    instances: ids.map((id) => ({ id, assemblyPath: 'Wing/Rib', mesh: { vertices: [], indices: [] } })),
  });
  const a = make('Balsa', ['1'], 1, 0),
    b = make('Plywood', ['2', '3'], 2, 1),
    c = make('Basswood', ['4'], 0, 0);
  const onMerge = vi.fn();
  const click = (selector: string) => act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  const labels = () => [...host.querySelectorAll('[data-placement]')].map((el) => el.textContent);
  const result = () => host.querySelector('.merge-result')!.textContent;
  try {
    act(() =>
      root.render(<MaterialMerge part={a} siblings={[b, c]} linked onMerge={onMerge} onClose={() => {}} />)
    );
    expect(host.querySelector('.merge-comparison')).toBeNull();
    expect(host.querySelector('.modal-actions')?.textContent).toBe('CancelMerge groups');
    expect(
      [...host.querySelectorAll('.merge-details strong')].map((el) => el.textContent?.split(' · ')[0])
    ).toEqual(['Balsa', 'Plywood', 'Basswood']);
    expect(result()).toContain('4 required · 0 spare · 1 cut');
    expect(result()).toContain('2 cuts stay in History');
    expect(labels()).toEqual(['Balsa', 'Balsa', 'Balsa', 'Balsa']);
    click('[data-placement="3"]');
    expect(labels()).toEqual(['Balsa', 'Plywood', 'Plywood', 'Balsa']);
    expect(result()).toContain('2 required');
    click('[aria-label="Stock to keep"]');
    click('[data-i="1"] button');
    expect(labels()).toEqual(['Plywood', 'Plywood', 'Plywood', 'Plywood']);
    expect(result()).toContain('4 required · 1 spare · 2 cut');
    expect(result()).toContain('1 cut stays in History');
    click('[data-placement="4"]');
    expect(labels()).toEqual(['Plywood', 'Plywood', 'Plywood', 'Basswood']);
    expect(onMerge).not.toHaveBeenCalled();
    expect(a.material).toBe('Balsa');
    click('.modal-actions .primary');
    expect(onMerge).toHaveBeenCalledExactlyOnceWith(['Balsa', 'Plywood'], 'Plywood');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
