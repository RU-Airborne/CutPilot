import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronUp, ChevronDown } from 'lucide-react';
import type { Part } from '../types';

// The active list owns selection order. Its controls live in the viewer even with the sidebar hidden.
export default function PartNavigation({
  host,
  order,
  selected,
  onSelect,
  enabled,
  leftQueue = false,
}: {
  host: HTMLElement;
  order: Part[];
  selected: string;
  onSelect: (id: string) => void;
  enabled: boolean;
  leftQueue?: boolean;
}) {
  const index = order.findIndex((p) => p.id === selected);
  // Completing a part removes its row before the operator moves on. Keep the gap
  // between its former neighbours until another part is selected.
  const last = useRef<{ id: string; index: number }>();
  useLayoutEffect(() => {
    if (index >= 0) last.current = { id: selected, index };
    else if (!leftQueue || last.current?.id !== selected) last.current = undefined;
  }, [selected, index, leftQueue]);
  const gap =
    index < 0 && leftQueue && last.current?.id === selected
      ? Math.min(last.current.index, order.length)
      : undefined;
  const previousIndex = (gap ?? (index < 0 ? order.length : index)) - 1;
  const nextIndex = gap ?? index + 1;
  const previous = order[previousIndex];
  const next = order[nextIndex];
  useEffect(() => {
    if (!enabled) return;
    function navigate(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          'input,textarea,select,[contenteditable],[role="slider"],[role="spinbutton"],[role="combobox"],[aria-haspopup],dialog,[role="menu"],[role="listbox"],[role="separator"]'
        )
      )
        return;
      if (
        document.querySelector(
          'dialog[open], [role="dialog"], [role="listbox"], [role="menu"], .modal-backdrop'
        )
      )
        return;
      const destinationIndex = event.key === 'ArrowUp' ? previousIndex : nextIndex;
      const destination = order[destinationIndex];
      if (!destination) return;
      event.preventDefault();
      onSelect(destination.id);
      const list = target?.closest('.part-row, .part-data-row')?.closest('.part-list, .tracker-queue');
      list
        ?.querySelectorAll<HTMLButtonElement>('.part-row, .table-part-preview')
        [destinationIndex]?.focus({ preventScroll: true });
    }
    window.addEventListener('keydown', navigate);
    return () => window.removeEventListener('keydown', navigate);
  }, [enabled, previousIndex, nextIndex, onSelect, order]);
  return createPortal(
    <nav className="part-navigation" aria-label="Part navigation">
      <button
        type="button"
        aria-label="Previous part"
        aria-keyshortcuts="ArrowUp"
        title="Previous part (↑)"
        disabled={!enabled || !previous}
        onClick={() => previous && onSelect(previous.id)}
      >
        <ChevronUp size={15} />
        <b>Previous</b>
      </button>
      <span aria-live="polite">
        {index < 0 ? order.length + ' visible' : index + 1 + ' of ' + order.length}
      </span>
      <button
        type="button"
        aria-label="Next part"
        aria-keyshortcuts="ArrowDown"
        title="Next part (↓)"
        disabled={!enabled || !next}
        onClick={() => next && onSelect(next.id)}
      >
        <b>Next</b>
        <ChevronDown size={15} />
      </button>
    </nav>,
    host
  );
}
