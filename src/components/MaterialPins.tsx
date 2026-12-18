import { useLayoutEffect, useRef, type CSSProperties, type MutableRefObject } from 'react';
import { Matrix4, Vector3, type Box3, type PerspectiveCamera } from 'three';
import { layoutPins, type MaterialPin } from '../materialView';

interface View {
  camera: PerspectiveCamera;
  objects: Map<string, { bounds: Box3; mesh: { visible: boolean } }>;
}

export function MaterialPins({
  pins,
  scene,
  hover,
  onHover,
  onPick,
}: {
  pins: MaterialPin[];
  scene: MutableRefObject<View | undefined>;
  hover: string;
  onHover: (id: string) => void;
  onPick: (id: string) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const el = layer.current!,
      host = el.parentElement!,
      stage = host.parentElement!;
    const nodes = Array.from(el.children) as HTMLDivElement[];
    const matrix = new Matrix4(),
      previous = new Matrix4();
    let frame = 0,
      dirty = true;
    const observer = new ResizeObserver(() => {
      dirty = true;
    });
    observer.observe(host);
    const place = () => {
      frame = requestAnimationFrame(place);
      if (!scene.current) return;
      const { camera, objects } = scene.current;
      matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      if (!dirty && previous.equals(matrix)) return;
      previous.copy(matrix);
      dirty = false;
      const width = el.clientWidth,
        height = el.clientHeight;
      const points = pins.flatMap(({ id }, i) => {
        const obj = objects.get(id);
        if (!obj?.mesh.visible) return [];
        const point = obj.bounds.getCenter(new Vector3()).applyMatrix4(matrix);
        const x = ((point.x + 1) * stage.clientWidth) / 2 - host.offsetLeft,
          y = ((1 - point.y) * stage.clientHeight) / 2 - host.offsetTop;
        if (Math.abs(point.z) > 1 || x < 0 || x > width || y < 0 || y > height) return [];
        return [{ id, x, y, width: nodes[i].offsetWidth }];
      });
      // Prioritize a hovered row when a dense view cannot fit all labels.
      if (points.length * 35 > height) points.sort((a, b) => Number(b.id === hover) - Number(a.id === hover));
      const positions = new Map(
        layoutPins(points, width, height).flatMap((p) => (p ? [[p.id, p] as const] : []))
      );
      nodes.forEach((node, i) => {
        const pos = positions.get(pins[i].id);
        node.style.visibility = pos ? 'visible' : 'hidden';
        if (!pos) return;
        const { left, top, dx, dy } = pos;
        node.style.transform = 'translate(' + left + 'px,' + top + 'px)';
        const stem = node.firstElementChild as HTMLElement;
        stem.style.width = Math.hypot(dx, dy) + 'px';
        stem.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
      });
    };
    place();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [scene, pins, hover]);
  return (
    <div className="material-pins" ref={layer}>
      {pins.map((pin) => (
        <div
          className={
            'model-pin' + (hover === pin.id || pin.highlighted ? ' hot' : '') + (pin.dimmed ? ' dimmed' : '')
          }
          key={pin.id}
          style={{ '--stock': pin.color } as CSSProperties}
        >
          <i aria-hidden="true" />
          <button
            type="button"
            disabled={pin.locked}
            title={pin.label}
            aria-pressed={pin.checked}
            aria-label={'Placement ' + pin.number + ' · ' + pin.label}
            onClick={() => onPick(pin.id)}
            onPointerEnter={() => onHover(pin.id)}
            onPointerLeave={() => onHover('')}
            onFocus={() => onHover(pin.id)}
            onBlur={() => onHover('')}
          >
            <b>{pin.number}</b>
            <span>{pin.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
