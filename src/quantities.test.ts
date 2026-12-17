import { expect, it } from 'vitest';
import { applySpareAmount, splitMaterial, targetCount } from './quantities';
import { progress, status, updatePart, validateProject } from './model';
import demo from './demo.json';
import type { Project } from './types';

function fixture() {
  const project = structuredClone(demo) as Project,
    part = project.parts[0];
  project.parts = [
    {
      ...part,
      quantity: 4,
      cut: 2,
      reviewed: true,
      material: 'Balsa',
      spare: 1,
      instances: [0, 1, 2, 3].map((i) => ({
        id: `placement-${i}`,
        assemblyPath: `Assembly/Wing/Rib ${i}`,
        mesh: part.mesh,
      })),
    },
  ];
  project.defaultSpare = 1;
  return project;
}
it('includes spares in completion and remaining totals without letting extras hide another shortage', () => {
  const p = fixture(),
    part = p.parts[0];
  expect(status({ ...part, cut: 4 })).toBe('partial');
  expect(status({ ...part, cut: 5 })).toBe('complete');
  expect(progress([part, { ...part, id: 'extra', cut: 20 }])).toMatchObject({
    required: 8,
    spare: 2,
    total: 10,
    cut: 22,
    remaining: 3,
  });
});
it('updates the default while retaining per-part overrides and allows restoring the default', () => {
  const p = fixture();
  p.parts.push(updatePart({ ...p.parts[0], id: 'override' }, { spare: 3 }));
  const next = applySpareAmount(p, 2);
  expect(next.parts.map((p) => p.spare)).toEqual([2, 3]);
  expect(p.parts[0].spare).toBe(1);
  next.parts[1] = updatePart(next.parts[1], { spare: 2, spareOverride: false });
  expect(applySpareAmount(next, 4).parts.map((p) => p.spare)).toEqual([4, 4]);
  expect(() => applySpareAmount(p, -1)).toThrow('Spare amount');
});
it('splits material stock without losing placements or assigning old cuts to the new material', () => {
  const p = fixture(),
    before = structuredClone(p),
    id = p.parts[0].id;
  p.parts[0].pdfUrl = 'https://example.com/balsa.pdf';
  const result = splitMaterial(p, id, ['placement-1', 'placement-3'], 'Plywood', 'ply');
  const [original, added] = result.parts;
  expect(original).toMatchObject({ id, quantity: 2, spare: 1, cut: 2, material: 'Balsa', reviewed: true });
  expect(added).toMatchObject({
    id: 'ply',
    quantity: 2,
    spare: 1,
    cut: 0,
    material: 'Plywood',
    reviewed: false,
  });
  expect(added.pdfUrl).toBeUndefined();
  expect(original.pdfUrl).toContain('balsa.pdf');
  expect(added.instances?.map((p) => p.id)).toEqual(['placement-1', 'placement-3']);
  expect(result.parts.flatMap((p) => p.instances!.map((i) => i.id)).sort()).toEqual(
    before.parts[0].instances!.map((i) => i.id)
  );
  expect(result.parts.map(targetCount)).toEqual([3, 3]);
  expect(p.parts[0].quantity).toBe(4);
  expect(validateProject(JSON.parse(JSON.stringify(result)))).toEqual(JSON.parse(JSON.stringify(result)));
});
it('refuses duplicate, missing or all occurrences in a material split', () => {
  const p = fixture(),
    id = p.parts[0].id;
  for (const ids of [[], ['missing'], ['placement-1', 'placement-1'], p.parts[0].instances!.map((p) => p.id)])
    expect(() => splitMaterial(p, id, ids, 'Plywood', 'ply')).toThrow();
  expect(() => splitMaterial(p, id, ['placement-1'], ' bAlSa ', 'ply')).toThrow('different material');
});
