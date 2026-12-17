import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// Keep one surface in place across selections. Retain its contents only for
// the exit transition so closing the panel never reveals an empty card.
export default function InspectorSlot({ children }: { children: ReactNode }) {
  const slot = useRef<HTMLDivElement>(null);
  const last = useRef<ReactNode>(null);
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => {
    const element = slot.current!;
    element.inert = !children;
    if (children) {
      last.current = children;
      setMounted(true);
      return;
    }
    let cancelled = false;
    function release() {
      if (cancelled) return;
      last.current = null;
      setMounted(false);
    }
    const transitions = element.getAnimations?.() ?? [];
    if (transitions.length) void Promise.allSettled(transitions.map((t) => t.finished)).then(release);
    else release();
    return () => {
      cancelled = true;
    };
  }, [children]);
  return (
    <div className="inspector-slot" ref={slot} data-open={!!children}>
      {children || (mounted && last.current)}
    </div>
  );
}
