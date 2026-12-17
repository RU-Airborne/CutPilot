import { expect, it } from 'vitest';
import type { Project } from './types';
import demo from './demo.json';
import { splitMaterial } from './quantities';
import { compatibleCutStock, materialSiblings, mergeMaterialGroups } from './materialGroups';
import { validateProject } from './model';
import { applySheetSnapshot, sheetPartKey } from './sheets';

function fixture() {
  const p = structuredClone(demo) as Project,
    part = p.parts[0];
  p.defaultSpare = 1;
  p.parts = [
    {
      ...part,
      id: 'rib',
      material: 'Balsa',
      stockThickness: 3.175,
      quantity: 4,
      spare: 1,
      cut: 2,
      reviewed: true,
      instances: [0, 1, 2, 3].map((i) => ({
        id: `copy-${i}`,
        assemblyPath: `Plane/Rib-${i}`,
        mesh: part.mesh,
      })),
    },
  ];
  return splitMaterial(p, 'rib', ['copy-2', 'copy-3'], 'Plywood', 'ply');
}
it('undoes a split with one spare allowance and all placements preserved', () => {
  const p = fixture(),
    before = structuredClone(p),
    result = mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged');
  expect(result.parts).toHaveLength(1);
  expect(result.parts[0]).toMatchObject({
    id: 'merged',
    material: 'Balsa',
    quantity: 4,
    spare: 1,
    cut: 2,
    reviewed: false,
    splitOrigin: 'rib',
  });
  expect(result.parts[0].instances?.map((i) => i.id).sort()).toEqual([
    'copy-0',
    'copy-1',
    'copy-2',
    'copy-3',
  ]);
  expect(result.cutHistory?.map((h) => h.reason)).toEqual(['merged', 'merged']);
  expect(p).toEqual(before);
  expect(validateProject(JSON.parse(JSON.stringify(result)))).toEqual(JSON.parse(JSON.stringify(result)));
});
it('keeps completed cuts from incompatible material, thickness and grain in history', () => {
  const p = fixture();
  p.parts[1].cut = 2;
  p.parts[1].cutDate = '2026-12-02';
  p.parts[1].stockThickness = 6.35;
  const result = mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged');
  expect(result.parts[0].cut).toBe(2);
  expect(result.parts[0].pdfUrl).toBeUndefined();
  expect(result.cutHistory?.find((h) => h.partId === 'ply')).toMatchObject({
    material: 'Plywood',
    stockThickness: 6.35,
    cut: 2,
    cutDate: '2026-12-02',
  });
  p.parts[1].material = 'Balsa';
  expect(compatibleCutStock(p.parts[0], p.parts[1])).toBe(false);
  p.parts[1].stockThickness = 3.175;
  p.parts[1].grain = 'perpendicular';
  expect(compatibleCutStock(p.parts[0], p.parts[1])).toBe(false);
  p.parts[1].grain = p.parts[0].grain;
  p.parts[1].grainAngle = p.parts[0].grainAngle;
  expect(mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged').parts[0].cut).toBe(4);
});
it('can merge some groups, then split and merge them again without losing family identity', () => {
  let p = fixture();
  p = splitMaterial(p, 'rib', ['copy-1'], 'Basswood', 'bass');
  p = mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged');
  expect(materialSiblings(p, p.parts[0]).map((p) => p.id)).toEqual(['bass']);
  p = splitMaterial(p, 'merged', ['copy-2'], 'Other', 'other');
  p = mergeMaterialGroups(p, ['merged', 'other', 'bass'], 'merged', 'all');
  expect(p.parts).toHaveLength(1);
  expect(p.parts[0].quantity).toBe(4);
  expect(validateProject(p)).toBe(p);
});
it('recovers old material allocations when their source and profile match', () => {
  const p = fixture();
  for (const part of p.parts) delete part.splitOrigin;
  expect(materialSiblings(p, p.parts[0])).toHaveLength(1);
  const q = mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged');
  expect(q.parts[0].quantity).toBe(4);
  p.parts[1].sourceName = 'unrelated';
  expect(materialSiblings(p, p.parts[0])).toHaveLength(0);
});
it('does not allow other parts, revisions, stale geometry, duplicate instances or excessive counts to merge', () => {
  const p = fixture();
  expect(() => mergeMaterialGroups(p, ['rib', 'rib'], 'rib', 'merged')).toThrow();
  for (const patch of [
    { splitOrigin: 'different' },
    { revision: 'other' },
    { sourceStale: true },
    { quantity: 100000 },
  ]) {
    const q = structuredClone(p);
    Object.assign(q.parts[1], patch);
    expect(() => mergeMaterialGroups(q, ['rib', 'ply'], 'rib', 'merged')).toThrow();
  }
  p.parts[1].instances![0].id = 'copy-0';
  expect(() => mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged')).toThrow('overlapping');
});
it('isolates the merged group from old tracker rows and preserves pending cut events', () => {
  const p = fixture();
  p.parts[1].material = 'Balsa';
  p.parts[1].cut = 1;
  const link = {
    spreadsheetId: 's'.repeat(30),
    title: 'Tracker',
    url: 'https://docs.google.com/',
    partSheetId: 1,
    logSheetId: 2,
    keys: p.parts.map((p) => sheetPartKey(p.id, p.revision)),
  };
  p.googleSheet = link;
  p.pendingCuts = [
    { id: 'cut-event', partId: 'ply', revision: p.parts[1].revision, delta: 1, at: '2026-12-02T12:00:00Z' },
  ];
  const q = mergeMaterialGroups(p, ['rib', 'ply'], 'rib', 'merged');
  const synced = applySheetSnapshot(
    q,
    {
      link,
      rows: p.parts.map((p) => ({ name: p.name, partId: p.id, revision: p.revision, cut: 20, quantity: 99 })),
      acknowledged: [],
      syncedAt: '2026-12-02T12:01:00Z',
    },
    true
  );
  expect(synced.parts[0]).toMatchObject({ quantity: 4, cut: 3 });
  expect(synced.pendingCuts).toEqual(p.pendingCuts);
  expect(validateProject(synced)).toBe(synced);
});
