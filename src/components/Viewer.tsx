import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import * as THREE from 'three';
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js';
import {
  Box,
  ChevronRight,
  Layers3,
  EyeOff,
  Focus,
  MoveHorizontal,
  Maximize,
  SwatchBook,
} from 'lucide-react';
import type { Part } from '../types';
import { occurrenceStatus } from '../model';
import { assemblyCamera, CameraGuide, groupFrame } from '../viewerCamera';
import { makeGrainMarker, disposeGrainMarker } from '../viewerGrain';
import { stockKey } from '../materials';
import { materialPalette, placements, type MaterialPin, type MaterialPreview } from '../materialView';
import { sameMaterialFamily } from '../materialGroups';
import { MaterialPins } from './MaterialPins';

const progressColors = {
  complete: 0x4bb681,
  partial: 0xe0aa55,
  pending: 0x6b9fe8,
  excluded: 0x727e8c,
  review: 0x9ba8b8,
};

interface PartObject {
  pickable: boolean;
  family: boolean;
  partId: string;
  source: Part['mesh'];
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  edges: THREE.LineSegments<THREE.EdgesGeometry, THREE.LineBasicMaterial>;
  bounds: THREE.Box3;
  grain?: THREE.Group;
  markerPart?: Part;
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
  preview,
  defaultMode,
  navigationRef,
  hideExcluded = false,
  onHideExcludedChange,
  materialRequest,
  children,
}: {
  modelName: string;
  parts: Part[];
  selected: string;
  onSelect: (id: string) => void;
  theme: string;
  focusRequest: number;
  preview?: MaterialPreview;
  defaultMode?: 'progress' | 'materials';
  navigationRef?: Ref<HTMLDivElement>;
  hideExcluded?: boolean;
  onHideExcludedChange?: (hidden: boolean) => void;
  materialRequest?: number;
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
  const [mode, setMode] = useState(defaultMode ?? 'materials');
  const [context, setContext] = useState(true);
  const [hover, setHover] = useState('');
  const mapping = !!preview || mode === 'materials';
  const editing = !!preview;
  const active = parts.find((p) => p.id === selected);
  const palette = useMemo(() => materialPalette(parts.map((p) => p.material)), [parts]);
  const family = useMemo(
    () =>
      mapping && active
        ? parts.filter(
            (p) => p.id === selected || (sameMaterialFamily(active, p) && p.revision === active.revision)
          )
        : [],
    [mapping, active, selected, parts]
  );
  const labels = useMemo<MaterialPin[]>(
    () =>
      preview?.pins ??
      placements(family).map((o) => ({
        id: o.id,
        number: o.number,
        label: o.part.material.trim() || 'Unassigned',
        color: palette(o.part.material),
      })),
    [preview?.pins, family, palette]
  );
  const pinMap = useMemo(() => new Map(labels.map((p) => [p.id, p])), [labels]);
  const hot = preview?.hover ?? hover;
  const onHover = preview?.onHover ?? setHover;
  const interaction = useRef({ preview, onHover, mapping });
  interaction.current = { preview, onHover, mapping };
  useEffect(() => {
    // Keep manual choices until the user enters a page or changes material groups.
    if (!defaultMode) return;
    setMode(defaultMode);
    setIsolated(false);
  }, [defaultMode, materialRequest]);
  const legend = useMemo(() => {
    const entries = new Map<string, string>();
    if (mapping && !editing)
      for (const p of parts) entries.set(stockKey(p.material), p.material.trim() || 'Unassigned');
    return [...entries];
  }, [mapping, editing, parts]);
  const regularGrain = useState(() => localStorage.getItem('cutpilot-show-grain') !== 'false');
  const materialGrain = useState(true);
  const [showGrain, setShowGrain] = mapping ? materialGrain : regularGrain;
  const [isolated, setIsolated] = useState(false),
    [error, setError] = useState('');
  const partName = active?.name;
  const title = isolated && partName ? partName : modelName;
  const detail = !isolated && partName !== title ? partName : undefined;
  const hasGeometry = parts.some((p) =>
    p.instances ? p.instances.some((instance) => instance.mesh.indices.length > 0) : p.mesh.indices.length > 0
  );
  const identity = parts.flatMap((p) => p.instances?.map((i) => i.id) || [p.id]).join('|');
  useEffect(() => {
    if (!mapping) localStorage.setItem('cutpilot-show-grain', String(showGrain));
  }, [showGrain, mapping]);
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
    function fit(animate = true) {
      const bounds = new THREE.Box3();
      for (const object of objects.values()) if (object.mesh.visible) bounds.union(object.bounds);
      if (bounds.isEmpty()) return;
      if (animate) guide.focus(bounds, performance.now(), reducedMotion());
      else guide.frame(bounds, performance.now(), reducedMotion());
      controls.update();
    }
    function focus(id: string) {
      const visible = [...objects.values()].filter((o) => (o.partId === id || o.family) && o.mesh.visible);
      const frame = groupFrame(visible.map((o) => o.bounds));
      for (const object of visible)
        if (object.grain) frame.bounds.union(new THREE.Box3().setFromObject(object.grain));
      if (!frame.bounds.isEmpty())
        guide.focus(
          frame.bounds,
          performance.now(),
          reducedMotion(),
          interaction.current.mapping ? undefined : frame.center
        );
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
    let down: { x: number; y: number; id: number } | undefined;
    const pointerDown = (event: PointerEvent) => {
      down =
        event.button === 0 && event.isPrimary
          ? { x: event.clientX, y: event.clientY, id: event.pointerId }
          : undefined;
      // Clicking a placement edits its stock without interrupting the orbit.
      if (!editing || !down) cancel();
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
      const hit = pick(event);
      if (hit) {
        if (interaction.current.preview) {
          interaction.current.preview.toggle(hit.object.userData.instanceId);
          return;
        }
        focusedInstance.current = hit.object.userData.instanceId;
        callback.current(hit.object.userData.id === selection.current ? '' : hit.object.userData.id);
      }
    };
    function pick(event: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect(),
        ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          (-(event.clientY - rect.top) / rect.height) * 2 + 1
        ),
        camera
      );
      return ray.intersectObjects(
        [...objects.values()]
          .filter((o) => o.mesh.visible && o.pickable && ray.ray.intersectsBox(o.bounds))
          .map((o) => o.mesh),
        false
      )[0];
    }
    const leave = () => {
      interaction.current.onHover('');
      renderer.domElement.style.cursor = '';
    };
    const move = (event: PointerEvent) => {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) {
        down = undefined;
        cancel();
      }
      if (!interaction.current.mapping || event.buttons) return;
      const hit = pick(event);
      renderer.domElement.style.cursor = hit ? 'pointer' : '';
      interaction.current.onHover(hit?.object.userData.instanceId ?? '');
    };
    const pointerCancel = () => {
      down = undefined;
    };
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.domElement.addEventListener('pointercancel', pointerCancel);
    renderer.domElement.addEventListener('pointermove', move);
    renderer.domElement.addEventListener('pointerleave', leave);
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
      controls.dispose();
      for (const object of objects.values()) dispose(object, scene);
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      renderer.domElement.removeEventListener('pointercancel', pointerCancel);
      renderer.domElement.removeEventListener('pointermove', move);
      renderer.domElement.removeEventListener('pointerleave', leave);
      renderer.domElement.removeEventListener('wheel', cancel);
      renderer.dispose();
      renderer.domElement.remove();
      state.current = undefined;
    };
  }, [hasGeometry, editing]);
  useEffect(() => {
    const s = state.current;
    if (!s) return;
    const css = mapping ? getComputedStyle(host.current!) : undefined;
    const edgeTint = new THREE.Color(theme === 'light' ? 0x101826 : 0xffffff);
    const colors = new Map<string, THREE.Color>();
    const tint = (token: string) => {
      if (!colors.has(token))
        colors.set(token, new THREE.Color(css?.getPropertyValue(token.slice(4, -1)).trim() || '#9199aa'));
      return colors.get(token)!;
    };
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
          mesh.userData.instanceId = instance.id;
          const edges = new THREE.LineSegments(
            new THREE.EdgesGeometry(geometry, 25),
            new THREE.LineBasicMaterial({ transparent: true })
          );
          object = {
            partId: part.id,
            pickable: true,
            family: false,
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
        const chosen = part.id === selected;
        const pin = pinMap.get(instance.id);
        const related = mapping && (!!pin || chosen);
        const ghost = mapping && !!active && (!related || !!pin?.dimmed);
        const highlighted = mapping && (!active || related) && (hot === instance.id || !!pin?.highlighted);
        object.family = related;
        object.pickable = !editing || (!!pin && !pin.locked);
        object.mesh.visible = object.edges.visible = editing
          ? related || context
          : isolated && selected
            ? chosen && instance.id === isolatedId
            : !hideExcluded || part.included;
        let solid = !ghost;
        const material = object.mesh.material,
          edge = object.edges.material;
        if (mapping) {
          const swatch = tint(pin?.color ?? palette(part.material));
          material.color.copy(swatch);
          material.emissive.copy(swatch).multiplyScalar(highlighted ? 0.62 : 0.08);
          edge.color.copy(swatch).lerp(edgeTint, highlighted ? 0.9 : 0.34);
          edge.opacity = ghost && !highlighted ? 0.14 : highlighted || chosen ? 1 : 0.65;
          edge.depthTest = solid && !highlighted;
          object.edges.renderOrder = highlighted ? 3 : 0;
        } else {
          const status = occurrenceStatus(part, index, instances.length);
          const color = progressColors[status];
          const hasCuts = status === 'complete' || status === 'partial';
          solid = chosen || hasCuts;
          material.color.setHex(chosen && !hasCuts ? 0xd3777d : color);
          material.emissive.setHex(chosen ? 0x2e080a : 0);
          edge.color.setHex(chosen ? (theme === 'light' ? 0x8f242b : 0xffb2b5) : color);
          edge.opacity = chosen ? 1 : part.included ? 0.7 : 0.22;
          edge.depthTest = !chosen && solid;
          object.edges.renderOrder = chosen ? 3 : 0;
        }
        if (material.transparent === solid) {
          material.transparent = !solid;
          material.needsUpdate = true;
        }
        material.opacity = solid ? 1 : 0;
        material.depthWrite = solid;
        const needsGrain = !editing && showGrain && chosen && object.mesh.visible;
        if (object.grain && (!needsGrain || object.markerPart !== part)) {
          disposeGrainMarker(object.grain);
          object.grain = undefined;
          object.markerPart = undefined;
        }
        if (needsGrain && !object.grain) {
          const marker = makeGrainMarker(part, instance.mesh, instance.sheetBasis);
          if (marker) {
            object.markerPart = part;
            object.grain = marker;
            s.grainScene.add(marker);
          }
        }
      }
    }
  }, [
    parts,
    selected,
    theme,
    hideExcluded,
    isolated,
    showGrain,
    focusRequest,
    editing,
    mapping,
    context,
    hot,
    active,
    palette,
    pinMap,
  ]);
  useEffect(() => {
    if (!selected) {
      setIsolated(false);
      focusedInstance.current = undefined;
    }
  }, [selected]);
  useEffect(() => {
    state.current?.fit(false);
  }, [identity, hideExcluded, hasGeometry]);
  useEffect(() => {
    if (mapping) {
      if (selected) state.current?.focus(selected);
      else state.current?.fit();
    } else {
      setHover('');
      if (state.current) state.current.renderer.domElement.style.cursor = '';
    }
  }, [mapping, editing]);
  useEffect(() => {
    if (!focusRequest) return;
    if (selected) state.current?.focus(selected);
    else state.current?.fit();
  }, [focusRequest]); // Editing a count must not restart focus.
  useEffect(() => {
    if (previousIsolation.current === isolated) return;
    previousIsolation.current = isolated;
    if (!selected) return;
    if (isolated) state.current?.focus(selected);
    else state.current?.fit();
  }, [isolated]);
  return (
    <section className={hasGeometry ? 'viewer' : 'viewer viewer-empty'}>
      {editing ? (
        <div className="preview-tools">
          <button
            type="button"
            disabled={!hasGeometry}
            onClick={() => state.current?.focus(selected)}
            title="Fit material groups"
          >
            <Focus size={15} />
            Fit parts
          </button>
          <button
            type="button"
            disabled={!hasGeometry}
            aria-pressed={context}
            onClick={() => setContext(!context)}
          >
            <Layers3 size={15} />
            {context ? 'Hide assembly' : 'Show assembly'}
          </button>
          {context && (
            <button
              disabled={!hasGeometry}
              aria-label="Fit entire assembly"
              title="Fit entire assembly"
              onClick={() => state.current?.fit()}
            >
              <Maximize size={15} />
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="viewer-heading">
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
          </div>
          <div className="viewer-controls">
            <div ref={navigationRef} className="viewer-navigation" />
            <div className="viewer-toolbar">
              <button
                disabled={!hasGeometry}
                title="Fit assembly in view"
                aria-label="Fit assembly in view"
                onClick={() => {
                  if (isolated) setIsolated(false);
                  else state.current?.fit();
                }}
              >
                <Maximize size={15} />
              </button>
              <div className="segmented" role="group" aria-label="Model display">
                <button
                  aria-label="Materials"
                  disabled={!hasGeometry}
                  aria-pressed={mapping}
                  className={mapping ? 'active' : ''}
                  onClick={() => {
                    setMode('materials');
                    setIsolated(false);
                  }}
                  title="Colour placements by material"
                >
                  <SwatchBook size={15} />
                  <span>Materials</span>
                </button>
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
                onClick={() => onHideExcludedChange?.(!hideExcluded)}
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
          </div>
          {mapping && hasGeometry && !active && (
            <div className="stock-legend" aria-label="Material colours">
              {legend.map(([key, name]) => (
                <span key={key}>
                  <i style={{ background: palette(key) }} />
                  {name}
                </span>
              ))}
            </div>
          )}
        </>
      )}
      <div
        ref={host}
        className="canvas-host"
        hidden={!hasGeometry}
        role="group"
        aria-label={'Interactive model, ' + (detail ? title + ' › ' + detail : title)}
      >
        {mapping && hasGeometry && !error && labels.length > 0 && (
          <MaterialPins
            pins={labels}
            scene={state}
            hover={hot}
            onHover={onHover}
            onPick={(id) => {
              if (preview) return preview.toggle(id);
              const target = state.current?.objects.get(id);
              if (target) {
                focusedInstance.current = id;
                onSelect(target.partId);
              }
            }}
          />
        )}
      </div>
      {!hasGeometry && (
        <div className="viewer-prompt" role="group" aria-label={`Model preview, ${modelName}`}>
          {children ?? <p>This project contains no 3D geometry.</p>}
        </div>
      )}
      {hasGeometry && error && <div className="viewer-error">{error}</div>}
    </section>
  );
}
