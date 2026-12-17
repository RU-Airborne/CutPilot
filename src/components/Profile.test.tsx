// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import Profile from './Profile';
import { grainDirection } from '../grain';
import demo from '../demo.json';
import type { Part } from '../types';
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
it('shows parallel and perpendicular grain at the chosen reference angle, with free rotation for free grain', () => {
  const part = { ...structuredClone(demo.parts[0]), grainAngle: 30 } as Part;
  act(() => root.render(<Profile part={{ ...part, grain: 'parallel' }} showGrain />));
  expect(host.querySelector('.grain-indicator')?.getAttribute('aria-label')).toBe('Grain: Parallel, 30°');
  act(() => root.render(<Profile part={{ ...part, grain: 'perpendicular' }} showGrain />));
  expect(host.querySelector('.grain-indicator')?.getAttribute('aria-label')).toBe(
    'Grain: Perpendicular, 120°'
  );
  act(() => root.render(<Profile part={{ ...part, grain: 'free' }} showGrain />));
  expect(host.querySelector('.grain-indicator')?.getAttribute('aria-label')).toBe('Grain: Free');
  expect(host.querySelector('.grain-indicator')?.textContent).toBe('Free');
});
it('keeps the cutting outline identical and leaves thumbnails free of grain annotations', () => {
  const part = structuredClone(demo.parts[0]) as Part;
  act(() => root.render(<Profile part={part} />));
  const paths = [...host.querySelectorAll('.profile-svg path')].map((p) => p.getAttribute('d'));
  act(() => root.render(<Profile part={part} showGrain />));
  expect([...host.querySelectorAll('.profile-svg path')].map((p) => p.getAttribute('d'))).toEqual(paths);
  act(() => root.render(<Profile part={part} compact showGrain />));
  expect(host.querySelector('.grain-guide')).toBeNull();
  expect(grainDirection({ grain: 'perpendicular', grainAngle: 300 }).angle).toBe(30);
  expect(grainDirection({ grain: 'parallel', grainAngle: -45 }).angle).toBe(315);
});
