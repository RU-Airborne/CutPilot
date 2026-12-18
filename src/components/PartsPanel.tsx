import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Check, ChevronDown, ChevronRight, Folder, List, ListTree, ArrowRight } from 'lucide-react';
import { GlassSelect } from './GlassSelect';
import PartNavigation from './PartNavigation';
import PartThumbnail from './PartThumbnail';
import { cadReadyForReview, ready, status } from '../model';
import { partGroups, groupAncestors, visibleGroupParts, type PartGroup } from '../partTree';
import { useUnits } from '../units';
import type { Part } from '../types';
import { stockThickness, thicknessLabel } from '../stock';
import { quantityComplete, spareCount, targetCount } from '../quantities';
import { materialColor } from '../materials';
import { CutProgress } from './ProgressBar';
const labels = {
  pending: 'Ready to cut',
  partial: 'Partly cut',
  complete: 'Cut',
  review: 'Not reviewed',
  excluded: 'Excluded',
};
const materialValue = (part: Part) =>
  part.material.trim() ? 'material:' + part.material.trim().toLowerCase() : 'unset';
const thicknessValue = (part: Part) =>
  stockThickness(part) === null ? 'unknown' : String(Number(stockThickness(part)!.toFixed(3)));

export default function PartsPanel({
  parts,
  selected,
  onSelect,
  onFiles,
  waitingForCad = false,
  navigationEnabled = true,
  navigationHost,
}: {
  parts: Part[];
  onFiles?: () => void;
  waitingForCad?: boolean;
  navigationEnabled?: boolean;
  navigationHost?: HTMLElement | null;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { units } = useUnits();
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all'),
    [material, setMaterial] = useState('all'),
    [thickness, setThickness] = useState('all');
  const [layout, setLayout] = useState(() =>
    localStorage.getItem('cutpilot-parts-layout') === 'list' ? 'list' : 'tree'
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const rows = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => localStorage.setItem('cutpilot-parts-layout', layout), [layout]);
  const materials = useMemo(() => {
    const values = new Map<string, string>();
    for (const part of parts) values.set(materialValue(part), part.material.trim() || 'Material not set');
    return [
      { value: 'all', label: 'Material' },
      ...[...values]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([value, label]) => ({
          value,
          label,
          color: value === 'unset' ? undefined : materialColor(label),
        })),
    ];
  }, [parts]);
  const thicknesses = useMemo(
    () => [
      { value: 'all', label: 'Thickness' },
      ...[...new Set(parts.map(thicknessValue))]
        .sort((a, b) => Number(a) - Number(b))
        .map((value) => ({
          value,
          label: value === 'unknown' ? 'Thickness unknown' : thicknessLabel(Number(value), units),
        })),
    ],
    [parts, units]
  );
  const visible = useMemo(
    () =>
      parts.filter(
        (p) =>
          `${p.name} ${p.sourceName} ${p.material} ${p.revision} ${p.assemblyPath}`
            .toLowerCase()
            .includes(query.toLowerCase()) &&
          (material === 'all' || materialValue(p) === material) &&
          (thickness === 'all' || thicknessValue(p) === thickness) &&
          (filter === 'all' ||
            (filter === 'remaining'
              ? p.included && p.cut < targetCount(p)
              : filter === 'ready'
                ? ready(p)
                : filter === 'review'
                  ? p.included && !ready(p)
                  : filter === 'updated'
                    ? cadReadyForReview(p, waitingForCad)
                    : status(p) === filter))
      ),
    [parts, query, material, thickness, filter, waitingForCad]
  );
  const { included, excluded, tree } = useMemo(() => {
    const included = visible.filter((part) => part.included);
    const excluded = visible.filter((part) => !part.included);
    return { included, excluded, tree: partGroups(included) };
  }, [visible]);
  useEffect(() => setCollapsed(new Set()), [query, material, thickness, filter]);
  useEffect(() => {
    const ancestors = groupAncestors(tree, selected);
    setCollapsed((old) => {
      const next = new Set(old);
      for (const key of ancestors) next.delete(key);
      return next.size === old.size ? old : next;
    });
    const frame = requestAnimationFrame(() =>
      rows.current.get(selected)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    );
    return () => cancelAnimationFrame(frame);
  }, [selected, tree, layout]);
  const order = useMemo(
    () => (layout === 'tree' ? visibleGroupParts(tree, collapsed) : included).concat(excluded),
    [tree, included, excluded, layout, collapsed]
  );
  const filtered = !!query || material !== 'all' || thickness !== 'all' || filter !== 'all';
  const showFiles = !!onFiles && parts.some((p) => p.included) && parts.every((p) => !p.included || ready(p));
  function toggle(key: string) {
    setCollapsed((old) => {
      const next = new Set(old);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }
  function row(part: Part, depth: number) {
    const updated = part.included && cadReadyForReview(part, waitingForCad);
    return (
      <button
        key={part.id}
        ref={(el) => {
          if (el) rows.current.set(part.id, el);
          else rows.current.delete(part.id);
        }}
        className={
          'part-row' + (part.id === selected ? ' selected' : '') + (part.included ? '' : ' is-excluded')
        }
        style={{ paddingLeft: 12 + depth * 13 }}
        onClick={() => onSelect(part.id === selected ? '' : part.id)}
        title={part.included ? part.name : part.name + ' · ' + part.assemblyPath}
        aria-pressed={part.id === selected}
      >
        <PartThumbnail part={part} />
        <span className="part-copy">
          <b>{part.name}</b>
          <small>
            <i className="material-dot" style={{ background: materialColor(part.material) }} />
            {part.material || 'Set material'} ·{' '}
            {stockThickness(part) === null
              ? 'Thickness unknown'
              : thicknessLabel(stockThickness(part), units)}
          </small>
          <span className={'status ' + (updated ? 'updated' : status(part))}>
            {!updated && status(part) === 'complete' && <Check size={10} />}{' '}
            {updated ? 'CAD updated' : labels[status(part)]}
          </span>
        </span>
        <span className={'row-qty ' + (quantityComplete(part) ? 'is-complete' : '')}>
          {part.cut}
          <em> / {targetCount(part)}</em>
          {spareCount(part) > 0 && (
            <small>
              {part.quantity} + {spareCount(part)} spare
            </small>
          )}
          <CutProgress part={part} />
        </span>
      </button>
    );
  }
  function branch(group: PartGroup, depth: number) {
    const open = !collapsed.has(group.key);
    return (
      <div className="part-branch" key={group.key}>
        <button
          className="assembly-row"
          style={{ paddingLeft: 10 + depth * 13 }}
          aria-expanded={open}
          onClick={() => toggle(group.key)}
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Folder size={14} />
          <span>{group.name}</span>
          <small>{group.count}</small>
        </button>
        {open && (
          <div role="group" aria-label={group.name}>
            {group.groups.map((g) => branch(g, depth + 1))}
            {group.parts.map((p) => row(p, depth + 1))}
          </div>
        )}
      </div>
    );
  }
  return (
    <section className="parts-panel">
      <div className="list-toolbar">
        <div className="segmented list-layout">
          <button
            title="Assembly tree"
            aria-label="Assembly tree"
            aria-pressed={layout === 'tree'}
            className={layout === 'tree' ? 'active' : ''}
            onClick={() => setLayout('tree')}
          >
            <ListTree size={14} />
          </button>
          <button
            title="Flat list"
            aria-label="Flat list"
            aria-pressed={layout === 'list'}
            className={layout === 'list' ? 'active' : ''}
            onClick={() => setLayout('list')}
          >
            <List size={14} />
          </button>
        </div>
        <div className="search">
          <Search size={15} />
          <input
            aria-label="Search parts"
            type="search"
            placeholder="Find a part…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div className="list-filters">
        <GlassSelect
          ariaLabel="Filter by material"
          value={material}
          onChange={setMaterial}
          options={materials}
        />
        <GlassSelect
          ariaLabel="Filter by thickness"
          value={thickness}
          onChange={setThickness}
          options={thicknesses}
        />
        <GlassSelect
          ariaLabel="Filter parts by status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'Status' },
            { value: 'remaining', label: 'Remaining' },
            { value: 'review', label: 'Needs review' },
            { value: 'updated', label: 'CAD updated' },
            { value: 'ready', label: 'Ready to cut' },
            { value: 'complete', label: 'Cut' },
            { value: 'excluded', label: 'Excluded' },
          ]}
        />
      </div>
      <div className="part-list-frame">
        <div className="part-list" aria-label="Parts">
          {layout === 'tree' ? (
            <>
              {tree.groups.map((g) => branch(g, 0))}
              {tree.parts.map((p) => row(p, 0))}
            </>
          ) : (
            included.map((p) => row(p, 0))
          )}
          {!!excluded.length && (
            <div role="group" aria-label="Excluded parts">
              <div className="excluded-heading">
                Excluded <span>{excluded.length}</span>
              </div>
              {excluded.map((p) => row(p, 0))}
            </div>
          )}
          {!visible.length && (
            <div className="empty-list">{parts.length ? 'No parts match these filters.' : 'No parts'}</div>
          )}
        </div>
      </div>
      {(filtered || showFiles) && (
        <div className="list-footer">
          {showFiles && (
            <button onClick={onFiles}>
              View cutting files
              <ArrowRight size={14} />
            </button>
          )}
          {filtered && (
            <button
              onClick={() => {
                setQuery('');
                setMaterial('all');
                setThickness('all');
                setFilter('all');
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      )}
      {navigationHost && (
        <PartNavigation
          host={navigationHost}
          order={order}
          selected={selected}
          onSelect={onSelect}
          enabled={navigationEnabled}
        />
      )}
    </section>
  );
}
