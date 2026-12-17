// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SplitWorkbench from './SplitWorkbench';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1300 } as DOMRect);
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: () => void) {}
      observe() {
        this.callback();
      }
      disconnect() {}
    }
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function render() {
  act(() =>
    root.render(
      <SplitWorkbench viewer={<div>Assembly</div>}>
        <div>Part list and details</div>
      </SplitWorkbench>
    )
  );
}
function separator() {
  return host.querySelector<HTMLElement>('[role="separator"]')!;
}
function sidebarWidth() {
  return parseFloat(host.querySelector<HTMLElement>('.workbench')!.style.gridTemplateColumns);
}
function pointer(type: string, x: number) {
  act(() => separator().dispatchEvent(new MouseEvent(type, { clientX: x, button: 0, bubbles: true })));
}
it('resizes by dragging while keeping the model visible and retaining the chosen width', () => {
  render();
  const before = sidebarWidth();
  pointer('pointerdown', 300);
  pointer('pointermove', 400);
  expect(sidebarWidth()).toBeCloseTo(before + 100);
  pointer('pointermove', 5000);
  pointer('pointerup', 5000);
  expect(1300 - sidebarWidth() - 10).toBeGreaterThanOrEqual(640);
  const saved = sidebarWidth();
  act(() => root.render(null));
  render();
  expect(sidebarWidth()).toBeCloseTo(saved);
  act(() => separator().dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  expect(sidebarWidth()).toBeCloseTo(before);
});
it('supports keyboard resizing and clamps both extremes', () => {
  render();
  const before = sidebarWidth();
  const key = (key: string) =>
    act(() => separator().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  key('ArrowRight');
  expect(sidebarWidth()).toBeCloseTo(before + 20);
  key('Home');
  expect(sidebarWidth()).toBeGreaterThanOrEqual(180);
  expect(separator().getAttribute('aria-valuenow')).toBe(separator().getAttribute('aria-valuemin'));
  key('End');
  expect(separator().getAttribute('aria-valuenow')).toBe(separator().getAttribute('aria-valuemax'));
  key('Enter');
  expect(sidebarWidth()).toBeCloseTo(before);
});
it('collapses and restores the sidebar without remounting the model or the list', () => {
  render();
  const stage = host.querySelector('.model-stage')!.firstChild;
  const list = host.querySelector('.workbench')!.lastChild;
  const toggle = host.querySelector<HTMLButtonElement>('.sidebar-toggle')!;
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(separator()).toBeNull();
  act(() => toggle.click());
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(host.querySelector('.model-stage')!.firstChild).toBe(stage);
  expect(host.querySelector('.workbench')!.lastChild).toBe(list);
});
