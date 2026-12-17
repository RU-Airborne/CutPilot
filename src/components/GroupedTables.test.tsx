// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CuttingFiles from './CuttingFiles';
import Tracker from './Tracker';
import demo from '../demo.json';
import type { Part, Project } from '../types';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
function fixture(): Part[] {
  const part = { ...structuredClone(demo.parts[0]), cut: 0 } as Part;
  return [
    {
      ...part,
      id: 'wing',
      name: 'Wing rib',
      assemblyPath: 'Aircraft/Wing/Ribs/Rib',
      included: true,
      reviewed: true,
    },
    {
      ...part,
      id: 'tail',
      name: 'Tail rib',
      assemblyPath: 'Aircraft/Tail/Rib',
      included: true,
      reviewed: false,
    },
    {
      ...part,
      id: 'loose',
      name: 'Loose plate',
      assemblyPath: 'Loose plate',
      included: true,
      reviewed: true,
    },
    {
      ...part,
      id: 'hardware',
      name: 'Bolt',
      assemblyPath: 'Aircraft/Hardware/Bolt',
      included: false,
      profile: null,
    },
  ];
}
function render(view: 'files' | 'tracker', select = vi.fn(), exportParts = vi.fn(), parts = fixture()) {
  act(() =>
    root.render(
      view === 'files' ? (
        <CuttingFiles parts={parts} busy={false} onSelect={select} onExport={exportParts} />
      ) : (
        <Tracker
          project={{ ...structuredClone(demo), parts } as Project}
          selected=""
          onSelect={select}
          onReview={() => {}}
          onCut={() => {}}
          onComment={() => {}}
          onChange={() => {}}
          run={async (_label, work) => work()}
          onNotice={() => {}}
          account={{ configured: false, signedIn: false, email: '' }}
          onAccount={() => {}}
          onSnapshot={() => {}}
          sync={async () => true}
          syncing={false}
          syncError=""
          lastSync=""
          onDisconnect={() => {}}
        />
      )
    )
  );
}
function folder(name: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('.table-folder-toggle')].find(
    (b) => b.querySelector('span')?.textContent === name
  )!;
}
const names = () =>
  [...host.querySelectorAll('.table-part-preview > span:last-child')].map((n) => n.textContent);
const queue = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.queue-tabs button')].find((b) =>
    b.textContent!.startsWith(name)
  )!;
it.each(['files', 'tracker'] as const)(
  '%s groups thumbnails by hierarchy and keeps unfiled parts accessible',
  (view) => {
    const select = vi.fn();
    render(
      view,
      select,
      vi.fn(),
      fixture().map((p) => ({ ...p, reviewed: true }))
    );
    expect(names()).toEqual(['Wing rib', 'Tail rib', 'Loose plate']);
    expect(host.querySelectorAll('[aria-label^="Flat PDF preview"]')).toHaveLength(3);
    expect(folder('Ribs')).toBeDefined();
    expect(folder('Hardware')).toBeUndefined();
    act(() => folder('Wing').click());
    expect(folder('Wing').getAttribute('aria-expanded')).toBe('false');
    expect(names()).toEqual(['Tail rib', 'Loose plate']);
    act(() =>
      host.querySelector('svg.profile-svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    );
    expect(select).toHaveBeenCalledWith('tail');
    act(() => folder('Wing').click());
    expect(names()).toEqual(['Wing rib', 'Tail rib', 'Loose plate']);
  }
);
it('collapsing folders does not change bulk export or individual readiness', () => {
  const exportParts = vi.fn(),
    select = vi.fn();
  render('files', select, exportParts);
  const rows = [...host.querySelectorAll('.part-data-row')];
  expect(rows[0].querySelector<HTMLButtonElement>('td:last-child button')!.disabled).toBe(false);
  act(() => rows[0].querySelector<HTMLButtonElement>('td:last-child button')!.click());
  expect(exportParts).toHaveBeenLastCalledWith(['wing']);
  act(() => folder('Aircraft').click());
  act(() => host.querySelector<HTMLButtonElement>('.tracker-header .primary')!.click());
  expect(exportParts).toHaveBeenLastCalledWith();
  act(() => queue('To review').click());
  expect(names()).toEqual(['Tail rib']);
  const review = host.querySelector<HTMLButtonElement>('.part-data-row td:last-child button')!;
  expect(review.textContent).toBe('Review part');
  act(() => review.click());
  expect(select).toHaveBeenCalledWith('tail');
  expect(exportParts).toHaveBeenCalledTimes(2);
});
it('keeps review and readiness together and moves completed parts out of the cutting queue', () => {
  const parts = fixture();
  parts[0] = { ...parts[0], quantity: 3, spare: 1, cut: 3 };
  parts[2] = { ...parts[2], quantity: 2, cut: 2 };
  const exportParts = vi.fn();
  render('files', vi.fn(), exportParts, parts);
  expect(names()).toEqual(['Wing rib']);
  expect(host.querySelector('.cut-status.partial')?.textContent).toBe('Partly cut');
  act(() => host.querySelector<HTMLButtonElement>('.part-data-row td:last-child button')!.click());
  expect(names()).toEqual(['Wing rib']);
  act(() => queue('Cut ').click());
  expect(names()).toEqual(['Loose plate']);
  expect(host.querySelector('.cut-status.cut')).not.toBeNull();
  act(() => queue('To review').click());
  expect(names()).toEqual(['Tail rib']);
});
it('separates tracker cut and uncut lists without losing partly cut items or spares', () => {
  const parts = fixture();
  parts[0] = { ...parts[0], quantity: 3, spare: 1, cut: 3 };
  parts[2] = { ...parts[2], quantity: 2, cut: 2 };
  render('tracker', vi.fn(), vi.fn(), parts);
  expect(names()).toEqual(['Wing rib', 'Tail rib']);
  expect(host.querySelector('.cut-status.partial')).not.toBeNull();
  expect(host.querySelector('.cut-status.uncut')).not.toBeNull();
  act(() => queue('Cut ').click());
  expect(names()).toEqual(['Loose plate']);
  expect(host.querySelector('.cut-status.cut')).not.toBeNull();
  expect(host.querySelector('.tracker-header button')?.textContent).toBe('Export XLSX');
});
it('selects a tracker part once from any cell and keeps folder clicks separate', () => {
  const select = vi.fn();
  render('tracker', select);
  const row = host.querySelector<HTMLTableRowElement>('.part-data-row')!;
  for (const target of [
    row,
    ...row.cells,
    ...row.querySelectorAll<HTMLElement>('.stock-detail, .cut-status, button'),
  ]) {
    select.mockClear();
    act(() => target.click());
    expect(select.mock.calls).toEqual([['wing']]);
  }
  select.mockClear();
  act(() => folder('Wing').click());
  expect(select).not.toHaveBeenCalled();
});
it.each(['files', 'tracker'] as const)(
  '%s keeps the CAD updated label after geometry is prepared',
  (view) => {
    const parts = fixture().map((p) => ({
      ...p,
      cadUpdated: true,
      sourceStale: false,
      reviewed: false,
      cut: 0,
    }));
    render(view, vi.fn(), vi.fn(), parts);
    if (view === 'files') act(() => queue('To review').click());
    expect(host.querySelectorAll('.cut-status.updated')).toHaveLength(3);
    if (view === 'files')
      expect(
        [...host.querySelectorAll<HTMLButtonElement>('.part-data-row td:last-child button')].every(
          (b) => b.textContent === 'Review part'
        )
      ).toBe(true);
  }
);

it.each(['files', 'tracker'] as const)('%s searches the current queue without changing totals', (view) => {
  render(
    view,
    vi.fn(),
    vi.fn(),
    fixture().map((p) => ({ ...p, reviewed: true }))
  );
  const search = host.querySelector<HTMLInputElement>('[aria-label="Search queue"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'tail');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(names()).toEqual(['Tail rib']);
  expect(host.querySelector('.queue-tabs [aria-selected="true"] b')?.textContent).toBe('3');
  act(() => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(names()).toHaveLength(3);
});
