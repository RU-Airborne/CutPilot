// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { Group, Mesh, type BufferGeometry, type Material, type Scene } from 'three';
import Viewer from './Viewer';
import type { Part } from '../types';
import demo from '../demo.json';

// Use the real camera, controls, meshes and raycasting, with no WebGL device.
const draw = vi.hoisted(() => vi.fn<(scene: Scene) => void>());
vi.mock('three', async (importOriginal) => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    domElement = document.createElement('canvas');
    setPixelRatio() {}
    clear() {}
    clearDepth() {}
    render = draw;
    dispose() {}
  },
}));

it('shows grain, keeps hovered context outlined and resets a manual display choice only on entry', () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  let frame: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frame = fn;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const host = document.createElement('div'),
    root = createRoot(host);
  document.body.append(host);
  const rib = (id: string, z: number): Part => ({
    ...(demo.parts[0] as Part),
    id,
    included: true,
    cut: 0,
    grain: 'parallel',
    mesh: { vertices: [-50, -50, z, 50, -50, z, 0, 50, z], indices: [0, 1, 2] },
    sheetBasis: { xAxis: [1, 0, 0], yAxis: [0, 1, 0] },
  });
  const parts = [rib('selected', 0), { ...rib('front', 1), included: false }];
  const select = vi.fn();
  const changeVisibility = vi.fn();
  function render(
    mode: 'materials' | 'progress',
    materialRequest = 0,
    hideExcluded = false,
    selected = 'selected'
  ) {
    act(() =>
      root.render(
        <Viewer
          modelName="Wing"
          parts={parts}
          selected={selected}
          hideExcluded={hideExcluded}
          onHideExcludedChange={changeVisibility}
          onSelect={select}
          theme="dark"
          defaultMode={mode}
          focusRequest={selected === 'front' ? 1 : 0}
          materialRequest={materialRequest}
        />
      )
    );
  }
  const button = (label: string) => host.querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!;
  const pressed = (label: string) => button(label).getAttribute('aria-pressed');
  try {
    render('materials');
    const toolbar = host.querySelector('.viewer-controls > .viewer-navigation + .viewer-toolbar');
    expect(toolbar?.querySelector('[aria-label="Model display"]')).toBeTruthy();
    expect(host.querySelector('.viewer-heading .viewer-navigation')).toBeNull();
    expect(
      [...host.querySelectorAll('[aria-label="Model display"] button')].map((b) =>
        b.getAttribute('aria-label')
      )
    ).toEqual(['Materials', 'Cut status']);
    expect(pressed('Materials')).toBe('true');
    expect(pressed('Grain')).toBe('true');
    frame!(performance.now());
    const [[assembly], [grain]] = draw.mock.calls;
    expect(grain.children.some((o) => o instanceof Group)).toBe(true);
    const mesh = (id: string) =>
      assembly.children.find((o) => o instanceof Mesh && o.userData.id === id) as Mesh<
        BufferGeometry,
        Material
      >;
    expect(mesh('selected').material.opacity).toBe(1);
    const front = mesh('front');
    expect(front.material.opacity).toBe(0);
    const canvas = host.querySelector('canvas')!;
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    const pointer = (type: string) =>
      act(() => {
        const event = new MouseEvent(type, { clientX: 50, clientY: 50, bubbles: true });
        Object.assign(event, { isPrimary: true, pointerId: 1 });
        canvas.dispatchEvent(event);
      });
    pointer('pointermove');
    expect(canvas.style.cursor).toBe('pointer');
    expect(front.material.opacity).toBe(0);
    expect(front.material.depthWrite).toBe(false);
    pointer('pointerdown');
    pointer('pointerup');
    expect(select).toHaveBeenCalledWith('front');
    act(() => button('Grain').click());
    expect(grain.children.some((o) => o instanceof Group)).toBe(false);
    act(() => button('Cut status').click());
    render('materials');
    expect(pressed('Cut status')).toBe('true');
    render('materials', 1);
    expect(pressed('Materials')).toBe('true');
    render('progress', 1);
    expect(pressed('Cut status')).toBe('true');
    expect(pressed('Grain')).toBe('true');
    render('materials', 1);
    expect(pressed('Materials')).toBe('true');
    expect(host.querySelector('canvas')).toBe(canvas);
    act(() => button('Hide excluded').click());
    expect(changeVisibility).toHaveBeenCalledWith(true);
    render('materials', 1, true);
    expect(front.visible).toBe(false);
    render('materials', 1, false, 'front');
    expect(pressed('Hide excluded')).toBe('false');
    expect(front.visible).toBe(true);
    expect(front.material.opacity).toBe(1);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
