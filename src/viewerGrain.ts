import * as THREE from 'three';
import type { Mesh, Part, SheetBasis } from './types';
import { grainDirection } from './grain';

export function grainPlacement(mesh: Mesh, basis: SheetBasis) {
  const x = new THREE.Vector3(...basis.xAxis),
    y = new THREE.Vector3(...basis.yAxis),
    normal = x.clone().cross(y).normalize();
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity],
    axes = [x, y, normal];
  for (let i = 0; i < mesh.vertices.length; i += 3) {
    const point = new THREE.Vector3().fromArray(mesh.vertices, i);
    axes.forEach((axis, j) => {
      const value = point.dot(axis);
      low[j] = Math.min(low[j], value);
      high[j] = Math.max(high[j], value);
    });
  }
  if (!low.every(Number.isFinite)) return null;
  const size = THREE.MathUtils.clamp(Math.max(high[0] - low[0], high[1] - low[1]) * 0.36, 12, 110);
  const position = x
    .clone()
    .multiplyScalar((low[0] + high[0]) / 2)
    .addScaledVector(y, (low[1] + high[1]) / 2)
    .addScaledVector(normal, (low[2] + high[2]) / 2);
  return { x, y, normal, size, position };
}

/** Rounded arrows stay centered on the sheet plane as the assembly rotates. */
export function makeGrainMarker(part: Part, mesh: Mesh, basis?: SheetBasis) {
  if (!part.profile || !basis) return null;
  const placement = grainPlacement(mesh, basis);
  if (!placement) return null;
  const { x, y, normal, size, position } = placement,
    group = new THREE.Group();
  group.position.copy(position);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, normal));
  group.scale.setScalar(size);
  const material = new THREE.MeshStandardMaterial({
    color: 0x247aff,
    emissive: 0x082a66,
    emissiveIntensity: 0.35,
    roughness: 0.32,
    metalness: 0.15,
  });
  function add(geometry: THREE.BufferGeometry, parent = group) {
    const object = new THREE.Mesh(geometry, material);
    object.renderOrder = 10;
    parent.add(object);
    return object;
  }
  const direction = grainDirection(part);
  if (direction.angle === null) {
    add(new THREE.TorusGeometry(0.3, 0.035, 12, 64));
    for (const sign of [1, -1]) {
      const head = add(new THREE.ConeGeometry(0.09, 0.18, 20));
      head.position.set(sign * 0.3, 0, 0);
      head.rotation.z = sign === 1 ? 0 : Math.PI;
    }
  } else {
    const arrow = new THREE.Group();
    group.add(arrow);
    arrow.rotation.z = THREE.MathUtils.degToRad(direction.angle);
    const shaft = add(new THREE.CylinderGeometry(0.035, 0.035, 0.7, 20), arrow);
    shaft.rotation.z = -Math.PI / 2;
    for (const sign of [1, -1]) {
      const head = add(new THREE.ConeGeometry(0.105, 0.2, 24), arrow);
      head.position.x = sign * 0.4;
      head.rotation.z = (-sign * Math.PI) / 2;
    }
  }
  return group;
}

export function disposeGrainMarker(group: THREE.Group) {
  const materials = new Set<THREE.Material>();
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material])
        materials.add(material);
    }
  });
  materials.forEach((material) => material.dispose());
  group.removeFromParent();
}
