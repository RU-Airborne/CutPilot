import { Box3, MathUtils, PerspectiveCamera, Vector3 } from 'three';

/** SolidWorks assemblies use Y as the vertical axis. Trackball rotation remains free. */
export function assemblyCamera() {
  const camera = new PerspectiveCamera(38, 1, 0.001, 100000);
  camera.up.set(0, 1, 0);
  camera.position.set(720, 280, 520);
  return camera;
}

export function groupFrame(boxes: Box3[]) {
  const bounds = new Box3(),
    center = new Vector3();
  const valid = boxes.filter((box) => !box.isEmpty());
  for (const box of valid) {
    bounds.union(box);
    center.add(box.getCenter(new Vector3()));
  }
  if (valid.length) center.divideScalar(valid.length);
  return { bounds, center };
}

export function framing(
  bounds: Box3,
  camera: PerspectiveCamera,
  direction: Vector3,
  center = bounds.getCenter(new Vector3())
) {
  const farthest = new Vector3();
  for (const axis of ['x', 'y', 'z'] as const)
    farthest[axis] = Math.max(
      Math.abs(bounds.min[axis] - center[axis]),
      Math.abs(bounds.max[axis] - center[axis])
    );
  const radius = Math.max(farthest.length(), 0.05);
  const vertical = MathUtils.degToRad(camera.fov) / 2;
  const horizontal = Math.atan(Math.tan(vertical) * camera.aspect);
  const offset =
    direction.lengthSq() > 0 ? direction.clone().normalize() : new Vector3(1, 0.75, 1).normalize();
  // A sphere leaves long assemblies tiny in a wide viewport. Bound the full
  // orbit of each corner using its height and radius about the camera up axis.
  const up = camera.up.clone().normalize();
  const tilt = Math.abs(offset.dot(up)),
    level = Math.sqrt(Math.max(0, 1 - tilt * tilt));
  let distance = 0.1;
  for (const x of [bounds.min.x, bounds.max.x])
    for (const y of [bounds.min.y, bounds.max.y])
      for (const z of [bounds.min.z, bounds.max.z]) {
        const v = new Vector3(x, y, z).sub(center);
        const height = Math.abs(v.dot(up)),
          radial = v.cross(up).length();
        const depth = height * tilt + radial * level;
        distance = Math.max(
          distance,
          depth +
            1.12 *
              Math.max((height * level + radial * tilt) / Math.tan(vertical), radial / Math.tan(horizontal))
        );
      }
  return { center, position: center.clone().addScaledVector(offset, distance), radius, distance };
}

/** Automatic motion owns the camera only until the next manual interaction. */
export class CameraGuide {
  private movement?: {
    from: Vector3;
    fromTarget: Vector3;
    to: Vector3;
    toTarget: Vector3;
    started: number;
    axis: Vector3;
  };
  private orbitAxis?: Vector3;
  private bounds?: Box3;
  private last = 0;
  constructor(
    private camera: PerspectiveCamera,
    private target: Vector3
  ) {}
  get active() {
    return !!(this.movement || this.orbitAxis);
  }
  cancel() {
    this.movement = undefined;
    this.orbitAxis = undefined;
    this.bounds = undefined;
    this.last = 0;
  }

  // A panel or sidebar changes the clear aspect ratio while we are moving.
  // Retarget the same flight without advancing the camera or resetting its clock.
  resize() {
    if (!this.bounds) return;
    const move = this.movement;
    const direction = this.camera.position.clone().sub(this.target);
    const frame = framing(this.bounds, this.camera, direction, move?.toTarget ?? this.target);
    if (move) move.to.copy(frame.position);
    else {
      this.camera.position.copy(frame.position);
      this.camera.lookAt(this.target);
    }
    if (frame.distance * 10 > this.camera.far) {
      this.camera.far = frame.distance * 10;
      this.camera.updateProjectionMatrix();
    }
  }
  frame(bounds: Box3, time: number, reducedMotion = false, center?: Vector3) {
    this.focus(bounds, time, true, center);
    if (!reducedMotion) {
      this.orbitAxis = this.camera.up.clone().normalize();
      this.last = time;
    }
  }
  focus(bounds: Box3, time: number, reducedMotion = false, center?: Vector3) {
    this.cancel();
    this.bounds = bounds.clone();
    const framed = framing(bounds, this.camera, this.camera.position.clone().sub(this.target), center);
    this.camera.near = Math.max(0.001, framed.radius / 10000);
    this.camera.far = Math.max(this.camera.far, framed.distance * 10);
    this.camera.updateProjectionMatrix();
    if (reducedMotion) {
      this.camera.position.copy(framed.position);
      this.target.copy(framed.center);
      this.camera.lookAt(this.target);
      return;
    }
    this.movement = {
      from: this.camera.position.clone(),
      fromTarget: this.target.clone(),
      to: framed.position,
      toTarget: framed.center,
      started: time,
      axis: this.camera.up.clone().normalize(),
    };
    this.last = time;
  }
  tick(time: number) {
    const delta = this.last ? Math.min((time - this.last) / 1000, 0.05) : 0;
    this.last = time;
    if (this.movement) {
      const move = this.movement,
        t = Math.max(0, Math.min(1, (time - move.started) / 550)),
        ease = t * t * (3 - 2 * t);
      // Interpolate zoom in ratios so small parts grow steadily throughout the move.
      const start = move.from.distanceTo(move.fromTarget),
        end = move.to.distanceTo(move.toTarget);
      const zoom =
        start > 0 && end > 0 ? start * Math.pow(end / start, ease) : MathUtils.lerp(start, end, ease);
      // Keep the destination on screen when a small part is near the edge.
      const pan = start > end ? 1 - ((1 - ease) * zoom) / start : (ease * zoom) / end;
      this.target.lerpVectors(move.fromTarget, move.toTarget, pan);
      this.camera.position.subVectors(move.to, move.toTarget).setLength(zoom).add(this.target);
      if (t === 1) {
        this.camera.position.copy(move.to);
        this.target.copy(move.toTarget);
        this.orbitAxis = move.axis;
        this.movement = undefined;
      }
    } else if (this.orbitAxis) {
      this.camera.position
        .sub(this.target)
        .applyAxisAngle(this.orbitAxis, delta * 0.13)
        .add(this.target);
    } else return;
    this.camera.lookAt(this.target);
  }
}
