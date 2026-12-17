import { describe, it, expect } from 'vitest';
import { mergeBom, updatePart, validateProject, progress, progressSegments, occurrenceStatus } from './model';
import demo from './demo.json';
import type { Project } from './types';
const fresh = () => structuredClone(demo) as Project;
describe('production state', () => {
  it('divides every required and spare piece into one progress segment without counting extras twice', () => {
    const part = { ...fresh().parts[0], included: true, reviewed: true };
    const parts = [
      { ...part, quantity: 1, spare: 1, cut: 3 },
      { ...part, quantity: 4, spare: 1, cut: 2 },
      { ...part, quantity: 3, spare: 1, cut: 0 },
      { ...part, quantity: 2, spare: 1, cut: 0, reviewed: false },
      { ...part, included: false, quantity: 100, cut: 50 },
    ];
    const segments = progressSegments(parts);
    expect(segments).toEqual({ cut: 4, reviewed: 4, partial: 3, remaining: 3 });
    expect(Object.values(segments).reduce((sum, n) => sum + n, 0)).toBe(progress(parts).total);
    expect(segments.reviewed + segments.partial + segments.remaining).toBe(progress(parts).remaining);
  });
  it('marks only completed placements solid within a grouped part', () => {
    const p = { ...fresh().parts[0], quantity: 3, cut: 1, reviewed: true };
    expect([0, 1, 2].map((i) => occurrenceStatus(p, i, 3))).toEqual(['complete', 'pending', 'pending']);
    expect(occurrenceStatus(p, 0, 1)).toBe('partial');
  });
  it('checks grouped placement meshes and identities when loading a project', () => {
    const p = fresh(),
      part = p.parts[0];
    part.instances = [{ id: 'copy-1', assemblyPath: part.assemblyPath, mesh: structuredClone(part.mesh) }];
    expect(validateProject(p)).toBe(p);
    part.instances[0].mesh.indices[0] = -1;
    expect(() => validateProject(p)).toThrow('placement');
  });
  it('bounds counts while preserving extra cut pieces', () => {
    const p = fresh().parts[0];
    expect(updatePart(p, { cut: 100001 }).cut).toBe(100000);
    expect(updatePart(p, { cut: -1 }).cut).toBe(0);
    expect(updatePart(p, { quantity: 0 }).quantity).toBe(1);
  });
  it('starts a new revision at zero and invalidates review after metadata changes', () => {
    const p = { ...fresh().parts[0], cut: 3, reviewed: true };
    const revised = updatePart(p, { revision: 'B' });
    expect(revised.reviewed).toBe(false);
    expect(revised.cut).toBe(0);
    expect(updatePart(p, { material: 'Plywood' }).cut).toBe(3);
    expect(updatePart(p, { material: 'Plywood' }).reviewed).toBe(false);
    expect(updatePart(p, { grainAngle: 90 }).reviewed).toBe(false);
  });
  it('does not multiply a BOM total by occurrence count', () => {
    const p = fresh();
    p.parts = [p.parts[0], { ...p.parts[0], id: 'second' }];
    const r = mergeBom(p, [{ name: p.parts[0].sourceName, quantity: 2, material: 'Ply' }]);
    expect(r.project.parts.map((p) => p.quantity)).toEqual([1, 1]);
    expect(r.matched).toBe(2);
  });
  it('leaves ambiguous BOM matches unchanged', () => {
    const p = fresh();
    const r = mergeBom(p, [
      { name: p.parts[0].name, quantity: 2 },
      { name: p.parts[0].name, quantity: 3 },
    ]);
    expect(r.project.parts[0]).toEqual(p.parts[0]);
    expect(r.warnings).toHaveLength(1);
  });
  it('excludes non-sheet parts from production progress', () => {
    const p = fresh();
    const sum = progress(p.parts);
    expect(sum.total).toBe(p.parts.filter((p) => p.included).length);
  });
  it('rejects malformed geometry and duplicate IDs in project files', () => {
    const p = fresh();
    expect(validateProject(p)).toBe(p);
    p.parts[0].mesh.indices[0] = -1;
    expect(() => validateProject(p)).toThrow('mesh');
    const q = fresh();
    q.parts[1].id = q.parts[0].id;
    expect(() => validateProject(q)).toThrow('identifiers');
  });
});
