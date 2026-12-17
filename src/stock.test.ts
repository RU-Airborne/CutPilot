import { expect, it } from 'vitest';
import { parseThickness, stockThickness, stockMismatch, thicknessLabel } from './stock';
import { dimensions, measurement } from './units';
import { mergeBom, ready, updatePart, validateProject } from './model';
import { previewTracker } from './tracker';
import { applySheetSnapshot } from './sheets';
import demo from './demo.json';
import type { Project, SheetSnapshot } from './types';
const project = () => structuredClone(demo) as Project;
it('accepts fractional and decimal stock in inches and metric input without rescaling CAD', () => {
  expect(parseThickness('1/8', 'imperial')).toBe(3.175);
  expect(parseThickness('1/4', 'imperial')).toBe(6.35);
  expect(parseThickness('.125', 'imperial')).toBe(3.175);
  expect(parseThickness('3.175', 'metric')).toBe(3.175);
  for (const value of ['1/0', '-3', 'bad', '0', '1001']) expect(parseThickness(value, 'metric')).toBeNull();
  expect(thicknessLabel(3.175, 'imperial')).toBe('1/8″');
  expect(thicknessLabel(6.35, 'imperial')).toBe('1/4″');
  expect(measurement(25.4, 'imperial')).toBe('1 in');
  expect(dimensions(25.4, 50.8, 'imperial')).toBe('1 × 2 in');
});
it('keeps sheet choices per part, clears review, and preserves CAD profiles and counts', () => {
  const p = project().parts[0],
    next = updatePart({ ...p, reviewed: true }, { stockThickness: 6.35 });
  expect(next.thickness).toBe(p.thickness);
  expect(next.profile).toBe(p.profile);
  expect(next.cut).toBe(p.cut);
  expect(stockThickness(next)).toBe(6.35);
  expect(next.reviewed).toBe(false);
  expect(ready(next)).toBe(false);
  expect(stockMismatch(next)).toBe(true);
  expect(stockThickness(updatePart(next, { stockThickness: null }))).toBe(p.thickness);
  expect(updatePart(next, { stockThickness: NaN }).stockThickness).toBe(6.35);
});
it('reads older projects and validates persisted stock', () => {
  const p = project();
  expect(validateProject(p)).toBe(p);
  p.parts[0].stockThickness = 3.175;
  expect(validateProject(JSON.parse(JSON.stringify(p))).parts[0].stockThickness).toBe(3.175);
  p.parts[0].stockThickness = -1;
  expect(() => validateProject(p)).toThrow('sheet thickness');
});
it('imports stock via BOM and refuses cut counts intended for a different stock', () => {
  const p = project(),
    part = p.parts[0];
  const merged = mergeBom(p, [{ name: part.sourceName, stockThickness: 6.35 }]);
  expect(merged.project.parts[0].stockThickness).toBe(6.35);
  const result = previewTracker(p, [
    { name: part.name, partId: part.id, revision: part.revision, stockThickness: 99, cut: 12 },
  ]);
  expect(result.changes).toHaveLength(0);
  expect(result.warnings[0]).toContain('thickness differs');
});
it('pulls stock metadata explicitly and leaves it alone during cut-only synchronization', () => {
  const p = project(),
    part = p.parts[0];
  const snapshot = {
    link: {
      spreadsheetId: 'test',
      title: 'Test',
      url: 'https://example.com',
      partSheetId: 1,
      logSheetId: 2,
      keys: [],
    },
    rows: [
      {
        name: part.name,
        partId: part.id,
        revision: part.revision,
        material: 'Basswood',
        stockThickness: 6.35,
        reviewed: true,
      },
    ],
    acknowledged: [],
    syncedAt: '',
  } as SheetSnapshot;
  expect(applySheetSnapshot(p, snapshot).parts[0].stockThickness).toBeUndefined();
  const next = applySheetSnapshot(p, snapshot, true).parts[0];
  expect(next.stockThickness).toBe(6.35);
  expect(next.material).toBe('Basswood');
});
