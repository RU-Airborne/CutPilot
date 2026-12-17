import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';

const storageKey = 'cutpilot-sidebar-width';
const defaultWidth = 348;
export default function SplitWorkbench({ viewer, children }: { viewer: ReactNode; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; width: number }>();
  const [width, setWidth] = useState(() => Number(localStorage.getItem(storageKey)) || defaultWidth);
  const [available, setAvailable] = useState(1200),
    [collapsed, setCollapsed] = useState(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const el = host.current!;
    const observer = new ResizeObserver(() => setAvailable(el.getBoundingClientRect().width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => localStorage.setItem(storageKey, String(width)), [width]);
  const min = 280,
    max = Math.max(min, Math.min(480, Math.floor(available * 0.38), available - 650));
  const clamp = (value: number) => Math.max(min, Math.min(max, value));
  const pixels = clamp(width);
  function stop() {
    drag.current = undefined;
    setDragging(false);
  }
  const label = collapsed ? 'Show sidebar' : 'Hide sidebar';
  return (
    <div
      ref={host}
      className={'workbench' + (dragging ? ' resizing' : '') + (collapsed ? ' collapsed' : '')}
      style={
        {
          '--sidebar-width': pixels + 'px',
          gridTemplateColumns: collapsed ? '0px 0px minmax(0,1fr)' : `${pixels}px 10px minmax(0,1fr)`,
        } as CSSProperties
      }
    >
      <div className="model-stage">
        {viewer}
        <button
          className="sidebar-toggle"
          title={label}
          aria-label={label}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>
      {!collapsed && (
        <div
          className="viewer-resizer"
          role="separator"
          aria-label="Sidebar width"
          aria-orientation="vertical"
          tabIndex={0}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={pixels}
          aria-valuetext={pixels + ' pixels'}
          title="Drag to resize the sidebar. Double-click to reset."
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, width: pixels };
            setDragging(true);
          }}
          onPointerMove={(e) => {
            if (drag.current) setWidth(clamp(drag.current.width + e.clientX - drag.current.x));
          }}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
          onDoubleClick={() => setWidth(defaultWidth)}
          onKeyDown={(e) => {
            const sizes: Record<string, number> = {
              ArrowLeft: clamp(pixels - 20),
              ArrowRight: clamp(pixels + 20),
              Home: min,
              End: max,
              Enter: defaultWidth,
            };
            if (Object.hasOwn(sizes, e.key)) {
              e.preventDefault();
              setWidth(sizes[e.key]);
            }
          }}
        >
          <span />
        </div>
      )}
      {children}
    </div>
  );
}
