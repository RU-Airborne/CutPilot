import { lightPalette as LANE_COLORS_LIGHT } from '../backend/tracker-format.json';

// Branch palette reused from SolidLocker, GPL-3.0.
const LANE_COLORS_DARK = [
  '#4e8cff', // blue
  '#d29922', // amber
  '#39c5cf', // teal
  '#bc8cff', // violet
  '#f778ba', // pink
  '#3fb950', // green
  '#ff9f43', // orange
  '#e3b341', // gold
  '#2fb38f', // mint
  '#f47067', // coral
  '#a5b4fc', // periwinkle
  '#a3b83a', // lime
  '#8b949e', // slate
  '#e2a8f0', // orchid
  '#5ad1a6', // jade
  '#dbab7a', // sand
];

// Read the current theme on demand so switching it updates the branch colors.
function onLightBackground(): boolean {
  if (typeof document === 'undefined') return false;
  const chosen = document.documentElement.getAttribute('data-theme');
  if (chosen === 'light') return true;
  if (chosen === 'dark') return false;
  return window.matchMedia('(prefers-color-scheme: light)').matches;
}

export const LANE_COUNT = LANE_COLORS_DARK.length;

export function laneColor(i: number, light = onLightBackground()): string {
  const palette = light ? LANE_COLORS_LIGHT : LANE_COLORS_DARK;
  return palette[i % palette.length];
}

export function branchColor(name: string, branches: string[], light = onLightBackground()): string {
  const index = [...new Set(branches)].sort((a, b) => a.localeCompare(b)).indexOf(name);
  return laneColor(Math.max(0, index), light);
}
