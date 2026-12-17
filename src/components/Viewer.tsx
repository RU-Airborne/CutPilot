import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import { Box, ChevronRight, Layers3, EyeOff, Focus, MoveHorizontal, Maximize } from 'lucide-react';
import type { Part } from '../types';
import { occurrenceStatus } from '../model';
import { assemblyCamera, CameraGuide, groupFrame } from '../viewerCamera';
import { makeGrainMarker, disposeGrainMarker } from '../viewerGrain';

interface PartObject {
  partId: string;
  source: Part['mesh'];
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  edges: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;
  bounds: THREE.Box3;
  grain?: THREE.Group;
}
interface SceneState {
  scene: THREE.Scene;
  grainScene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: TrackballControls;
  objects: Map<string, PartObject>;
  guide: CameraGuide;
  fit: (animate?: boolean) => void;
  focus: (id: string) => void;
}
function dispose(object: PartObject, scene: THREE.Scene) {
  if (object.grain) disposeGrainMarker(object.grain);
  scene.remove(object.mesh, object.edges);
  object.mesh.geometry.dispose();
  object.mesh.material.dispose();
  object.edges.geometry.dispose();
  object.edges.material.dispose();
}

export default function Viewer({
  modelName,
  parts,
  selected,
  onSelect,
  theme,
  focusRequest,
  children,
}: {
  modelName: string;
  parts: Part[];
  selected: string;
  onSelect: (id: string) => void;
  theme: string;
  focusRequest: number;
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null),
    state = useRef<SceneState>(),
    callback = useRef(onSelect);
  callback.current = onSelect;
  const selection = useRef(selected);
  selection.current = selected;
  const previousIsolation = useRef(false);
  const focusedInstance = useRef<string>();
  const [mode, setMode] = useState<'progress' | 'solid'>('progress');
  const [hideExcluded, setHideExcluded] = useState(
    () => localStorage.getItem('cutpilot-hide-excluded') === 'true'
  );
  const [showGrain, setShowGrain] = useState(() => localStorage.getItem('cutpilot-show-grain') !== 'false');
  const [isolated, setIsolated] = useState(false),
    [error, setError] = useState('');
  const partName = parts.find((p) => p.id === selected)?.name;
  const title = isolated && partName ? partName : modelName;
  const detail = !isolated && partName !== title ? partName : undefined;
  const hasGeometry = parts.some((p) =>
    p.instances ? p.instances.some((instance) => instance.mesh.indices.length > 0) : p.mesh.indices.length > 0
  );
  const identity = parts.flatMap((p) => p.instances?.map((i) => i.id) || [p.id]).join('|');
  useEffect(() => localStorage.setItem('cutpilot-hide-excluded', String(hideExcluded)), [hideExcluded]);
  useEffect(() => localStorage.setItem('cutpilot-show-grain', String(showGrain)), [showGrain]);
  useEffect(() => {
    if (!hasGeometry) return;
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setError('3D graphics are unavailable. The cutting list and profile previews still work.');
      return;
    }
    setError('');
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.autoClear = false;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene(),
      grainScene = new THREE.Scene(),
      camera = assemblyCamera();
    const controls = new TrackballControls(camera, renderer.domElement);
    controls.staticMoving = true;
    controls.rotateSpeed = 2.5;
    controls.zoomSpeed = 1.2;
    controls.panSpeed = 0.5;
    controls.keys = ['', '', ''];
    const guide = new CameraGuide(camera, controls.target),
      objects = new Map<string, PartObject>();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x65758a, 2.5));
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(1, -1, 2);
    camera.add(light);
    scene.add(camera);
    grainScene.add(new THREE.HemisphereLight(0xffffff, 0x182b54, 2));
    const grainLight = new THREE.DirectionalLight(0xffffff, 2.8);
    grainScene.add(grainLight, grainLight.target);
    const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function fit(animate = false) {
      const bounds = new THREE.Box3();
      for (const object of objects.values()) if (object.mesh.visible) bounds.union(object.bounds);
      if (bounds.isEmpty()) return;
      if (animate) guide.focus(bounds, performance.now(), reducedMotion());
      else guide.frame(bounds, performance.now(), reducedMotion());
      controls.update();
    }
    function focus(id: string) {
      const visible = [...objects.values()].filter((o) => o.partId === id && o.mesh.visible);
      const frame = groupFrame(visible.map((o) => o.bounds));
      for (const object of visible)
        if (object.grain) frame.bounds.union(new THREE.Box3().setFromObject(object.grain));
      if (!frame.bounds.isEmpty())
        guide.focus(frame.bounds, performance.now(), reducedMotion(), frame.center);
    }
    state.current = { scene, grainScene, camera, renderer, controls, objects, guide, fit, focus };
    let renderWidth = 0,
      renderHeight = 0;
    const stage = el.parentElement!;
    const resize = new ResizeObserver(() => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      // Frame against the clear area, then extend the projection behind the
      // floating card. The same projection is used for picking on both sides.
      // The inspector only moves the view offset. Keep the WebGL buffer intact.
      if (renderWidth !== stage.clientWidth || renderHeight !== stage.clientHeight) {
        renderWidth = stage.clientWidth;
        renderHeight = stage.clientHeight;
        renderer.setSize(renderWidth, renderHeight);
        controls.handleResize();
      }
      camera.setViewOffset(w, h, -el.offsetLeft, -el.offsetTop, renderWidth, renderHeight);
      guide.resize();
    });
    resize.observe(el);
    resize.observe(stage);
    const cancel = () => guide.cancel();
    controls.addEventListener('start', cancel);
    let down: { x: number; y: number; id: number } | undefined;
    const pointerDown = (event: PointerEvent) => {
      cancel();
      down =
        event.button === 0 && event.isPrimary
          ? { x: event.clientX, y: event.clientY, id: event.pointerId }
          : undefined;
    };
    const pointerUp = (event: PointerEvent) => {
      const start = down;
      down = undefined;
      if (
        !start ||
        event.pointerId !== start.id ||
        event.button !== 0 ||
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4
      )
        return;
      const rect = renderer.domElement.getBoundingClientRect(),
        ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          (-(event.clientY - rect.top) / rect.height) * 2 + 1
        ),
        camera
      );
      const hit = ray.intersectObjects(
        [...objects.values()].filter((o) => o.mesh.visible).map((o) => o.mesh),
        false
      )[0];
      if (hit) {
        focusedInstance.current = hit.object.userData.instanceId;
        callback.current(hit.object.userData.id === selection.current ? '' : hit.object.userData.id);
      }
    };
    const pointerCancel = () => {
      down = undefined;
    };
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.domElement.addEventListener('pointercancel', pointerCancel);
    renderer.domElement.addEventListener('wheel', cancel, { passive: true });
    // A separate depth pass keeps centered arrows visible through the sheet,
    // while their cylinders, cones and rings retain normal 3D self-occlusion.
    let frame = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      guide.tick(time);
      controls.update();
      renderer.clear();
      renderer.render(scene, camera);
      grainLight.position.copy(camera.position);
      grainLight.target.position.copy(controls.target);
      renderer.clearDepth();
      renderer.render(grainScene, camera);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      controls.removeEventListener('start', cancel);
      controls.dispose();
      for (const object of objects.values()) dispose(object, scene);
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      renderer.domElement.removeEventListener('pointercancel', pointerCancel);
      renderer.domElement.removeEventListener('wheel', cancel);
      renderer.dispose();
      renderer.domElement.remove();
      state.current = undefined;
    };
  }, [hasGeometry]);
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const ids = new Set(parts.flatMap((p) => p.instances?.map((i) => i.id) || [p.id]));
    for (const [id, object] of s.objects)
      if (!ids.has(id)) {
        dispose(object, s.scene);
        s.objects.delete(id);
      }
    for (const part of parts) {
      const instances = part.instances || [{ id: part.id, mesh: part.mesh, sheetBasis: part.sheetBasis }];
      const isolatedId = instances.find((i) => i.id === focusedInstance.current)?.id || instances[0].id;
      for (const [index, instance] of instances.entries()) {
        let object = s.objects.get(instance.id);
        if (object && object.source !== instance.mesh) {
          dispose(object, s.scene);
          s.objects.delete(instance.id);
          object = undefined;
        }
        if (!object) {
          const geometry = new THREE.BufferGeometry();
          geometry.setAttribute('position', new THREE.Float32BufferAttribute(instance.mesh.vertices, 3));
          geometry.setIndex(instance.mesh.indices);
          geometry.computeVertexNormals();
          geometry.computeBoundingBox();
          const mesh = new THREE.Mesh(
            geometry,
            new THREE.MeshStandardMaterial({ metalness: 0.08, roughness: 0.7, side: THREE.DoubleSide })
          );
          mesh.userData.id = part.id;
          mesh.userData.instanceId = instance.id;
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(geometry, 25),
            new THREE.LineBasicMaterial({ transparent: true })
          );
          object = {
            partId: part.id,
            source: instance.mesh,
            mesh,
            edges,
            bounds: geometry.boundingBox!.clone(),
          };
          s.objects.set(instance.id, object);
          s.scene.add(mesh, edges);
        }
        // A material split reuses the placement geometry under a new part ID.
        object.partId = part.id;
        object.mesh.userData.id = part.id;
        const st = occurrenceStatus(part, index, instances.length),
          chosen = part.id === selected;
        const color =
          st === 'complete'
            ? 0x4bb681
            : st === 'partial'
              ? 0xe0aa55
              : st === 'pending'
                ? 0x6b9fe8
                : st === 'excluded'
                  ? 0x727e8c
                  : 0x9ba8b8;
        const solid =
          chosen || mode === 'solid' || (mode === 'progress' && (st === 'complete' || st === 'partial'));
        object.mesh.visible = object.edges.visible =
          isolated && selected ? chosen && instance.id === isolatedId : !hideExcluded || part.included;
        const material = object.mesh.material;
        material.color.setHex(chosen && st !== 'complete' && st !== 'partial' ? 0xd3777d : color);
        material.emissive.setHex(chosen ? 0x2e080a : 0);
        if (material.transparent === solid) {
          material.transparent = !solid;
          material.needsUpdate = true;
        }
        material.opacity = solid ? 1 : 0;
        material.depthWrite = solid;
        object.edges.material.color.setHex(chosen ? (theme === 'light' ? 0x8f242b : 0xffb2b5) : color);
        object.edges.material.opacity = chosen ? 1 : part.included ? 0.7 : 0.22;
        object.edges.material.depthTest = !chosen && solid;
        object.edges.renderOrder = chosen ? 3 : 0;
        if (object.grain) {
          disposeGrainMarker(object.grain);
          object.grain = undefined;
        }
        if (showGrain && chosen && object.mesh.visible) {
          const marker = makeGrainMarker(part, instance.mesh, instance.sheetBasis);
          if (marker) {
            object.grain = marker;
            s.grainScene.add(marker);
          }
        }
      }
    }
  }, [parts, selected, mode, theme, hideExcluded, isolated, showGrain, focusRequest]);
  useEffect(() => {
    if (!selected) {
      setIsolated(false);
      focusedInstance.current = undefined;
    }
  }, [selected]);
  useEffect(() => {
    state.current?.fit();
  }, [identity, hideExcluded, hasGeometry]);
  useEffect(() => {
    if (!focusRequest) return;
    if (selected) state.current?.focus(selected);
    else state.current?.fit(true);
  }, [focusRequest]); // Editing a count must not restart focus.
  useEffect(() => {
    if (previousIsolation.current === isolated) return;
    previousIsolation.current = isolated;
    if (!selected) return;
    if (isolated) state.current?.focus(selected);
    else state.current?.fit(true);
  }, [isolated]);
  return (
    <section className={hasGeometry ? 'viewer' : 'viewer viewer-empty'}>
      <span className="viewer-title" title={detail ? title + ' › ' + detail : title}>
        {isolated ? <Box size={15} /> : <Layers3 size={15} />}
        <b>{title}</b>
        {detail && (
          <>
            <ChevronRight size={12} />
            <span>{detail}</span>
          </>
        )}
      </span>
      <div className="viewer-toolbar">
        <button
          disabled={!hasGeometry}
          title="Fit assembly in view"
          aria-label="Fit assembly in view"
          onClick={() => {
            if (isolated) setIsolated(false);
            else state.current?.fit(true);
          }}
        >
          <Maximize size={15} />
        </button>
        <div className="segmented" role="group" aria-label="Model display">
          <button
            aria-label="Cut status"
            className={mode === 'progress' ? 'active' : ''}
            disabled={!hasGeometry}
            aria-pressed={mode === 'progress'}
            onClick={() => setMode('progress')}
            title="Cut parts filled, uncut parts outlined"
          >
            <Layers3 size={14} />
            <span>Cut status</span>
          </button>
          <button
            className={mode === 'solid' ? 'active' : ''}
            disabled={!hasGeometry}
            aria-label="Show solids"
            aria-pressed={mode === 'solid'}
            onClick={() => setMode('solid')}
            title="Show all parts filled"
          >
            <Box size={14} />
            <span>Solid</span>
          </button>
        </div>
        <button
          aria-label="Grain"
          className={'grain-toggle' + (showGrain ? ' active' : '')}
          disabled={!hasGeometry}
          aria-pressed={showGrain}
          onClick={() => setShowGrain((value) => !value)}
          title="Show grain arrows on selected parts"
        >
          <MoveHorizontal size={15} />
          <span>Grain</span>
        </button>
        <button
          aria-label="Hide excluded"
          className={hideExcluded ? 'active' : ''}
          disabled={!hasGeometry}
          aria-pressed={hideExcluded}
          onClick={() => setHideExcluded((value) => !value)}
          title="Hide excluded parts"
        >
          <EyeOff size={14} />
          <span>Hide excluded</span>
        </button>
        {selected && (
          <button
            aria-label={isolated ? 'Show assembly' : 'Isolate part'}
            className={isolated ? 'active' : ''}
            aria-pressed={isolated}
            disabled={!hasGeometry || !selected}
            onClick={() => setIsolated((value) => !value)}
            title={isolated ? 'Show the assembly' : 'View the selected part by itself'}
          >
            <Focus size={14} />
            <span>{isolated ? 'Show assembly' : 'Isolate part'}</span>
          </button>
        )}
      </div>
      <div
        ref={host}
        className="canvas-host"
        hidden={!hasGeometry}
        role="group"
        aria-label={'Interactive model, ' + (detail ? title + ' › ' + detail : title)}
      />
      {!hasGeometry && (
        <div className="viewer-prompt" role="group" aria-label={`Model preview, ${modelName}`}>
          {children ?? <p>This project contains no 3D geometry.</p>}
        </div>
      )}
      {hasGeometry && error && <div className="viewer-error">{error}</div>}
    </section>
  );
}
