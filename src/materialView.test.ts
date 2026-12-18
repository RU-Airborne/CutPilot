import { expect, it } from 'vitest';
import { Box3, Vector3 } from 'three';
import { assemblyCamera, CameraGuide } from './viewerCamera';
import { placements, layoutPins, materialPalette } from './materialView';
import { materialColor, materialOptions } from './materials';
import type { Part } from './types';
import demo from './demo.json';

it('distinguishes identically named ribs and preserves their numbers across a material split', () => {
  const rib = (id: string, z: number) => ({
    id,
    assemblyPath: 'Wing_Flap_Ribs-1',
    mesh: { vertices: [-12, 0, z, 12, 4, z + 2], indices: [] },
  });
  const original = {
    ...demo.parts[0],
    id: 'original',
    material: 'Balsa',
    instances: [rib('tip', 395), rib('root', 22), rib('mid', 120)],
  } as Part;
  const split = [
    { ...original, instances: original.instances!.slice(1) },
    { ...original, id: 'split', material: 'Basswood', instances: original.instances!.slice(0, 1) },
  ];
  const before = placements([original]),
    after = placements(split);
  expect(before.map((p) => [p.number, p.axis, p.position])).toEqual([
    [1, 'Z', 23],
    [2, 'Z', 121],
    [3, 'Z', 396],
  ]);
  expect(after.map((p) => p.id)).toEqual(before.map((p) => p.id));
  expect(after[2].part.material).toBe('Basswood');
});

it('uses the same canonical material labels in the part and split selectors', () => {
  const options = materialOptions([' balsa ', '', 'Birch ply', 'BIRCH PLY']);
  expect([...options.values()]).toEqual(['Balsa', 'Basswood', 'Plywood', 'Other', 'Birch ply']);
  expect(materialColor('constructor')).toMatch(/^var\(--material-\d+\)$/);
});

it('keeps colliding custom stocks distinct, case insensitive and consistent with the preset palette', () => {
  const names = Array.from({ length: 13 }, (_, i) => 'Stock ' + i);
  const match = names.find((name) =>
    names.some((other) => name !== other && materialColor(name) === materialColor(other))
  )!;
  const other = names.find((name) => name !== match && materialColor(name) === materialColor(match))!;
  const colors = materialPalette(['Basswood', 'Balsa', match, other]);
  expect(colors(' balsa ')).toEqual(materialColor('Balsa'));
  expect(colors('Basswood')).toEqual(materialColor('Basswood'));
  expect(colors(other)).not.toEqual(colors(match));
  expect(colors(other.toUpperCase())).toEqual(colors(other));
});
it('separates projected callouts while preserving their targets at the viewport edge', () => {
  const list = layoutPins(
    ['x', 'y', 'z'].map((id) => ({ id, x: 6, y: 112, width: 120 })),
    320,
    240
  );
  expect(list.every((p) => !!p)).toBe(true);
  for (const p of list) {
    expect(p!.left).toBeGreaterThanOrEqual(0);
    expect(p!.top).toBeGreaterThanOrEqual(0);
    expect(p!.top + 30).toBeLessThanOrEqual(240);
    expect(p!.left + 60 + p!.dx).toBeCloseTo(6);
    expect(p!.top + 15 + p!.dy).toBeCloseTo(112);
    for (const other of list)
      if (other !== p) expect(Math.abs(other!.top - p!.top)).toBeGreaterThanOrEqual(35);
  }
});
it('keeps both Wing ribs visible while orbiting, including after resizing the viewer', () => {
  const camera = assemblyCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target);
  const ribs = new Box3(new Vector3(195, 0, 22), new Vector3(340, 30, 395));
  guide.focus(ribs, 100);
  guide.tick(650);
  expect(guide.active).toBe(true);
  const start = camera.position.clone();
  for (let i = 1; i <= 1000; i++) {
    if (i === 1 || i === 501) {
      camera.aspect = i === 1 ? 0.7 : 1.8;
      camera.updateProjectionMatrix();
      guide.resize();
    }
    guide.tick(650 + 50 * i);
    camera.updateMatrixWorld();
    for (const x of [195, 340])
      for (const y of [0, 30])
        for (const z of [22, 395]) {
          const p = new Vector3(x, y, z).project(camera);
          expect(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))).toBeLessThan(1);
        }
  }
  expect(
    camera.position.clone().sub(target).normalize().distanceTo(start.sub(target).normalize())
  ).toBeGreaterThan(0.1);
});
it('animates from the selected material group to the full Wing and resumes orbit', () => {
  const camera = assemblyCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target);
  const ribs = new Box3(new Vector3(195, 0, 174), new Vector3(340, 30, 243));
  const wing = new Box3(new Vector3(-20, -30, 0), new Vector3(420, 55, 860));
  guide.frame(ribs, 100);
  const origin = camera.position.clone(),
    start = target.clone(),
    end = wing.getCenter(new Vector3());
  guide.focus(wing, 200);
  expect(camera.position.equals(origin)).toBe(true);
  expect(target.equals(start)).toBe(true);
  guide.tick(475);
  const middle = camera.position.distanceTo(target);
  expect(middle).toBeGreaterThan(origin.distanceTo(start));
  expect(target.distanceTo(end)).toBeLessThan(start.distanceTo(end));
  expect(target.distanceTo(end)).toBeGreaterThan(0);
  guide.tick(750);
  expect(target.equals(end)).toBe(true);
  expect(camera.position.distanceTo(target)).toBeGreaterThan(middle);
  const fitted = camera.position.clone();
  guide.tick(800);
  expect(camera.position.distanceTo(fitted)).toBeGreaterThan(0);
  expect(camera.position.distanceTo(target)).toBeCloseTo(fitted.distanceTo(end));
});
