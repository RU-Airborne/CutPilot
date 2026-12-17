import type { Part } from './types';
import { measurement, type Units } from './units';

export const materialPresets = ['Balsa', 'Basswood', 'Plywood', 'Other'];
export const stockThickness = (part: Part) => part.stockThickness ?? part.thickness;
export const validThickness = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1000;
const fractions: [[number, string], ...[number, string][]] = [
  [1 / 32, '1/32'],
  [1 / 16, '1/16'],
  [3 / 32, '3/32'],
  [1 / 8, '1/8'],
  [3 / 16, '3/16'],
  [1 / 4, '1/4'],
  [3 / 8, '3/8'],
  [1 / 2, '1/2'],
  [3 / 4, '3/4'],
  [1, '1'],
];
export function thicknessLabel(mm: number | null, units: Units) {
  const fraction =
    units === 'imperial' && mm !== null
      ? fractions.find(([value]) => Math.abs(value * 25.4 - mm) < 0.003)
      : undefined;
  return fraction ? `${fraction[1]}″` : measurement(mm, units);
}
export function thicknessPresets(units: Units) {
  return (
    units === 'imperial'
      ? fractions.map(([value]) => Number((value * 25.4).toFixed(6)))
      : [0.8, 1, 1.5, 2, 3, 4, 6, 8, 10, 12]
  ).map((value) => ({ value: String(value), label: thicknessLabel(value, units) }));
}
export function parseThickness(text: string, units: Units): number | null {
  const match = text.trim().match(/^(\d+(?:\.\d*)?|\.\d+)(?:\s*\/\s*(\d+(?:\.\d*)?))?$/);
  if (!match) return null;
  const value = Number(
    ((Number(match[1]) / (match[2] ? Number(match[2]) : 1)) * (units === 'imperial' ? 25.4 : 1)).toFixed(6)
  );
  return validThickness(value) ? value : null;
}
export function stockMismatch(part: Part) {
  const stock = stockThickness(part);
  return (
    stock !== null &&
    part.thickness !== null &&
    Math.abs(stock - part.thickness) > Math.max(0.05, part.thickness * 0.02)
  );
}
