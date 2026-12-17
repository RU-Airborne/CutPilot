import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import demo from './demo.json';
import type { Part, SheetBasis } from './types';
import { grainPlacement, makeGrainMarker, disposeGrainMarker } from './viewerGrain';

const basis: SheetBasis = { xAxis: [0, 1, 0], yAxis: [0, 0, 1] };
const mesh = { vertices: [1, 10, 30, 3, 90, 30, 1, 10, 70, 3, 90, 70], indices: [0, 1, 2, 1, 3, 2] };
describe('assembly grain marker', () => {
  it('sits at the part center in its sheet plane, including translated placements', () => {
    const placement = grainPlacement(mesh, basis)!;
    expect(placement.position.toArray()).toEqual([2, 50, 50]);
    expect(placement.size).toBeCloseTo(28.8);
  });
  it('rotates the cylindrical arrow by 90 degrees for perpendicular grain', () => {
    const part = structuredClone(demo.parts[0]) as Part;
    const a = makeGrainMarker({ ...part, grain: 'parallel', grainAngle: 0 }, mesh, basis)!;
    const b = makeGrainMarker({ ...part, grain: 'perpendicular', grainAngle: 0 }, mesh, basis)!;
    a.updateMatrixWorld(true);
    b.updateMatrixWorld(true);
    const axis = new THREE.Vector3(1, 0, 0).transformDirection(a.children[0].matrixWorld),
      other = new THREE.Vector3(1, 0, 0).transformDirection(b.children[0].matrixWorld);
    expect(axis.distanceTo(new THREE.Vector3(...basis.xAxis))).toBeLessThan(1e-6);
    expect(other.distanceTo(new THREE.Vector3(...basis.yAxis))).toBeLessThan(1e-6);
    const shaft = a.children[0].children[0] as THREE.Mesh;
    expect(shaft.geometry).toBeInstanceOf(THREE.CylinderGeometry);
    expect(shaft.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(
      a.children[0].children.slice(1).every((o) => (o as THREE.Mesh).geometry instanceof THREE.ConeGeometry)
    ).toBe(true);
    expect(Math.abs(axis.dot(other))).toBeLessThan(1e-6);
    disposeGrainMarker(a);
    disposeGrainMarker(b);
  });
  it('uses a closed ring for free grain and does not invent axes for missing geometry', () => {
    const part = structuredClone(demo.parts[0]) as Part,
      marker = makeGrainMarker({ ...part, grain: 'free' }, mesh, basis)!;
    expect((marker.children[0] as THREE.Mesh).geometry).toBeInstanceOf(THREE.TorusGeometry);
    expect(marker.children).toHaveLength(3);
    expect(makeGrainMarker(part, mesh)).toBeNull();
    expect(makeGrainMarker({ ...part, profile: null }, mesh, basis)).toBeNull();
    disposeGrainMarker(marker);
  });
});
