import { expect, it } from 'vitest';
import { Box3, PerspectiveCamera, Vector3 } from 'three';
import { assemblyCamera, CameraGuide, framing, groupFrame } from './viewerCamera';
it.each([0.5, 1, 3])('frames every aircraft corner at aspect %s', (aspect) => {
  const camera = assemblyCamera(),
    bounds = new Box3(new Vector3(-762, -26, -832), new Vector3(762, 301, 352));
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  const frame = framing(bounds, camera, camera.position);
  camera.position.copy(frame.position);
  camera.lookAt(frame.center);
  camera.updateMatrixWorld();
  for (const x of [bounds.min.x, bounds.max.x])
    for (const y of [bounds.min.y, bounds.max.y])
      for (const z of [bounds.min.z, bounds.max.z]) {
        const projected = new Vector3(x, y, z).project(camera);
        expect(Math.abs(projected.x)).toBeLessThan(1);
        expect(Math.abs(projected.y)).toBeLessThan(1);
        expect(Math.abs(projected.z)).toBeLessThan(1);
      }
});
it('opens the SA26 aircraft upright with its fuselage across the viewer', () => {
  const camera = assemblyCamera(),
    bounds = new Box3(new Vector3(-762, -26, -832), new Vector3(762, 301, 352));
  camera.aspect = 3;
  camera.updateProjectionMatrix();
  const frame = framing(bounds, camera, camera.position);
  camera.position.copy(frame.position);
  camera.lookAt(frame.center);
  camera.updateMatrixWorld();
  const project = (point: Vector3) => {
    const v = point.project(camera);
    return { x: v.x * camera.aspect, y: v.y };
  };
  const center = project(frame.center.clone()),
    above = project(frame.center.clone().add(new Vector3(0, 100, 0)));
  expect(above.y).toBeGreaterThan(center.y);
  expect(above.x).toBeCloseTo(center.x);
  const nose = project(new Vector3(0, 100, bounds.min.z)),
    tail = project(new Vector3(0, 100, bounds.max.z));
  expect(Math.abs(nose.x - tail.x)).toBeGreaterThan(Math.abs(nose.y - tail.y));
});
it('focuses and orbits a selection until manual interaction cancels it', () => {
  const camera = new PerspectiveCamera(38, 2, 0.001, 100000),
    target = new Vector3();
  camera.position.set(400, -600, 300);
  const guide = new CameraGuide(camera, target),
    bounds = new Box3(new Vector3(0, 20, 0), new Vector3(100, 22, 50));
  guide.focus(bounds, 100);
  guide.tick(400);
  expect(target.y).toBeGreaterThan(0);
  guide.tick(650);
  expect(target.toArray()).toEqual([50, 21, 25]);
  const before = camera.position.clone();
  guide.tick(700);
  expect(camera.position.equals(before)).toBe(false);
  guide.cancel();
  camera.position.set(30, 40, 50);
  target.set(5, 6, 7);
  guide.tick(900);
  guide.tick(2000);
  expect(camera.position.toArray()).toEqual([30, 40, 50]);
  expect(target.toArray()).toEqual([5, 6, 7]);
});
it('keeps zooming while the floating inspector changes the viewport', () => {
  const camera = assemblyCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target);
  const assembly = new Box3(new Vector3(-500, -20, -100), new Vector3(500, 20, 100));
  const rib = new Box3(new Vector3(385, 0, 12), new Vector3(400, 2, 27));
  const center = rib.getCenter(new Vector3());
  camera.aspect = 2;
  guide.frame(assembly, 0);
  const start = camera.position.distanceTo(target);
  guide.focus(rib, 100);
  for (let i = 1; i <= 12; i++) {
    guide.tick(100 + i * 25);
    const before = camera.position.clone(),
      aim = target.clone();
    camera.setViewOffset(1200 - i * 60, 600, 0, 0, 1200, 600);
    guide.resize();
    expect(camera.position.equals(before)).toBe(true);
    expect(target.equals(aim)).toBe(true);
    expect(target.x).toBeGreaterThan(0);
    expect(target.x).toBeLessThan(center.x);
    expect(camera.position.distanceTo(target)).toBeLessThan(start);
  }
  guide.tick(650);
  expect(target.toArray()).toEqual(center.toArray());
  expect(camera.position.distanceTo(target)).toBeCloseTo(
    framing(rib, camera, camera.position.clone().sub(target)).distance
  );
  guide.cancel();
  const manual = camera.position.clone();
  camera.aspect = 3;
  guide.resize();
  expect(camera.position.equals(manual)).toBe(true);
});

it('interrupts a zoom from its current pose when selecting another part', () => {
  const camera = assemblyCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target);
  const a = new Box3(new Vector3(100, 0, 0), new Vector3(120, 20, 20));
  const b = new Box3(new Vector3(-80, 0, 0), new Vector3(-60, 20, 20));
  guide.focus(a, 100);
  guide.tick(320);
  const position = camera.position.clone(),
    aim = target.clone();
  guide.focus(b, 320);
  guide.tick(320);
  expect(camera.position.distanceTo(position)).toBeLessThan(0.00001);
  expect(target.distanceTo(aim)).toBeLessThan(0.00001);
  guide.tick(870);
  expect(target.toArray()).toEqual([-70, 10, 10]);
});

it('cancels an unfinished focus and honors reduced motion', () => {
  const camera = new PerspectiveCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target),
    bounds = new Box3(new Vector3(), new Vector3(10, 10, 1));
  camera.position.set(100, 100, 100);
  guide.focus(bounds, 100);
  guide.tick(200);
  guide.cancel();
  const position = camera.position.clone();
  guide.tick(3000);
  expect(camera.position.equals(position)).toBe(true);
  guide.focus(bounds, 4000, true);
  const still = camera.position.clone();
  guide.tick(5000);
  expect(camera.position.equals(still)).toBe(true);
  expect(target.toArray()).toEqual([5, 5, 0.5]);
});
it('centres repeated parts together and keeps every occurrence in view while orbiting', () => {
  const camera = assemblyCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target);
  camera.aspect = 2.5;
  camera.updateProjectionMatrix();
  const boxes = [-400, -100, 500].map(
    (x) => new Box3(new Vector3(x - 10, 0, -20), new Vector3(x + 10, 4, 20))
  );
  const group = groupFrame(boxes);
  expect(group.center.toArray()).toEqual([0, 2, 0]);
  guide.focus(group.bounds, 100, false, group.center);
  guide.tick(650);
  expect(target.toArray()).toEqual([0, 2, 0]);
  for (let frame = 0; frame < 1000; frame++) {
    guide.tick(650 + frame * 50);
    camera.updateMatrixWorld();
    for (const box of boxes)
      for (const corner of [box.min, box.max]) {
        const point = corner.clone().project(camera);
        expect(Math.abs(point.x)).toBeLessThan(1);
        expect(Math.abs(point.y)).toBeLessThan(1);
      }
  }
});
it('fits and starts orbiting the entire assembly on launch until the user interacts', () => {
  const camera = assemblyCamera(),
    target = new Vector3(),
    guide = new CameraGuide(camera, target),
    bounds = new Box3(new Vector3(-762, -26, -832), new Vector3(762, 301, 352));
  guide.frame(bounds, 100);
  expect(target.toArray()).toEqual([0, 137.5, -240]);
  expect(guide.active).toBe(true);
  const initial = camera.position.clone();
  guide.tick(150);
  expect(camera.position.equals(initial)).toBe(false);
  guide.cancel();
  const stopped = camera.position.clone();
  guide.tick(300);
  expect(camera.position.equals(stopped)).toBe(true);
  guide.frame(bounds, 400, true);
  expect(guide.active).toBe(false);
});
