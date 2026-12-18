import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import type { Part } from '../types';
import { partGroups, visibleGroupParts, type PartGroup } from '../partTree';
import PartThumbnail from './PartThumbnail';

export function PartTableLink({
  part,
  depth,
  onSelect,
  current,
}: {
  part: Part;
  depth: number;
  onSelect: (id: string) => void;
  current?: boolean;
}) {
  return (
    <button
      className="table-part table-part-preview"
      style={{ paddingLeft: depth * 14 }}
      title={part.name}
      aria-current={current || undefined}
      onClick={() => onSelect(part.id)}
    >
      <PartThumbnail part={part} />
      <span>{part.name}</span>
    </button>
  );
}

/** Use the same hierarchy as the part picker, with one row per cutting definition. */
export default function GroupedPartRows({
  parts,
  columns,
  renderPart,
  renderNavigation,
}: {
  parts: Part[];
  columns: number;
  renderPart: (part: Part, depth: number) => ReactNode;
  renderNavigation?: (order: Part[]) => ReactNode;
}) {
  const tree = useMemo(() => partGroups(parts), [parts]),
    [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  function toggle(key: string) {
    setCollapsed((old) => {
      const next = new Set(old);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  }
  function folder(group: PartGroup, depth: number): ReactNode {
    const open = !collapsed.has(group.key);
    return (
      <Fragment key={group.key}>
        <tr className="table-folder-row">
          <td colSpan={columns}>
            <button
              className="assembly-row table-folder-toggle"
              style={{ paddingLeft: 12 + depth * 14 }}
              aria-expanded={open}
              title={group.key.slice(1)}
              onClick={() => toggle(group.key)}
            >
              {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Folder size={14} />
              <span>{group.name}</span>
              <small>{group.count}</small>
            </button>
          </td>
        </tr>
        {open && (
          <>
            {group.groups.map((g) => folder(g, depth + 1))}
            {group.parts.map((p) => renderPart(p, depth + 1))}
          </>
        )}
      </Fragment>
    );
  }
  return (
    <>
      {tree.groups.map((g) => folder(g, 0))}
      {tree.parts.map((p) => renderPart(p, 0))}
      {renderNavigation?.(visibleGroupParts(tree, collapsed))}
    </>
  );
}
