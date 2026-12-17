import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, Check, ChevronDown, ChevronRight, Folder, FolderOpen, Layers3, Search } from 'lucide-react';
import { repositoryTree, type RepositoryNode } from '../../repositoryTree';
import type { GitSelection, GitSource, RecentProject } from '../../types';

const name = (path: string) =>
  path
    .split('/')
    .pop()!
    .replace(/\.sld(asm|prt)$/i, '');
const isPart = (path: string) => /\.sldprt$/i.test(path);
const key = (s: GitSelection) => JSON.stringify([s.assembly, s.configuration || '']);
type Model = { value: string; selection: GitSelection; label: string; keywords: string };
type TreeRow = {
  id: string;
  path: string;
  label: string;
  level: number;
  parent: number;
  expanded?: boolean;
  selection?: GitSelection;
};

function treeRows(models: Model[], query: string, toggled: Set<string>) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const byPath = new Map<string, Model[]>();
  for (const model of models) {
    if (!words.every((word) => model.keywords.includes(word))) continue;
    const path = model.selection.assembly;
    const variants = byPath.get(path) ?? [];
    variants.push(model);
    byPath.set(path, variants);
  }
  const rows: TreeRow[] = [];
  // Flatten visible nodes so the search field can navigate them with the arrow keys.
  function visit(nodes: RepositoryNode[], level: number, parent: number) {
    for (const { path, name, folder, children } of nodes) {
      if (folder) {
        const expanded = words.length ? !toggled.has(path) : toggled.has(path);
        const index = rows.length;
        rows.push({ id: 'folder:' + path, path, label: name, level, parent, expanded });
        if (expanded) visit(children, level + 1, index);
      } else {
        for (const model of byPath.get(path) ?? []) {
          rows.push({ id: model.value, path, label: model.label, selection: model.selection, level, parent });
        }
      }
    }
  }
  visit(repositoryTree([...byPath.keys()]), 1, -1);
  return rows;
}

type Props = {
  source: GitSource;
  recent: RecentProject[];
  signedIn: boolean;
  disabled: boolean;
  onChange: (selection: GitSelection) => void;
};

export function AssemblySelect({ source, recent, signedIn, disabled, onChange }: Props) {
  const { repository, branch, assembly, configuration, files } = source;
  const button = useRef<HTMLButtonElement>(null),
    popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [parts, setParts] = useState(false),
    [query, setQuery] = useState(''),
    [cursor, setCursor] = useState('');
  const [expanded, setExpanded] = useState(new Set<string>());
  const [collapsedMatches, setCollapsedMatches] = useState(new Set<string>());
  const choices = useMemo(() => {
    const saved = new Map<string, GitSelection[]>();
    const remember = (s: GitSelection) => {
      const rows = saved.get(s.assembly) ?? [];
      if (!rows.some((row) => key(row) === key(s))) rows.push(s);
      saved.set(s.assembly, rows);
    };
    remember({ repository, branch, assembly, configuration });
    for (const { git } of recent) {
      if (
        git &&
        git.repository.toLowerCase() === repository.toLowerCase() &&
        git.branch === branch &&
        /\.sld(asm|prt)$/i.test(git.assembly)
      )
        remember(git);
    }
    // The snapshot lists every model in the branch. Offline, only offer saved workspaces.
    const paths = new Set(saved.keys());
    if (signedIn) for (const path of Object.keys(files)) if (/\.sld(asm|prt)$/i.test(path)) paths.add(path);
    const models = [...paths].flatMap((path) => {
      const rows = saved.get(path) ?? [{ repository, branch, assembly: path }];
      return rows.map((selection) => ({
        value: key(selection),
        selection,
        label: name(path) + (rows.length > 1 ? ' · ' + (selection.configuration || 'Default') : ''),
        keywords: (path + ' ' + (selection.configuration || '')).toLocaleLowerCase(),
      }));
    });
    return {
      assemblies: models.filter((m) => !isPart(m.selection.assembly)),
      parts: models.filter((m) => isPart(m.selection.assembly)),
    };
  }, [repository, branch, assembly, configuration, files, recent, signedIn]);

  const currentPart = isPart(assembly),
    current = key(source);
  const currentGroup = currentPart ? choices.parts : choices.assemblies;
  const group = parts ? choices.parts : choices.assemblies;
  const searching = !!query.trim();
  const folders = searching ? collapsedMatches : expanded;
  const results = useMemo(() => treeRows(group, query, folders), [group, query, folders]);
  const index = results.findIndex((row) => row.id === cursor);
  const active =
    index >= 0
      ? index
      : searching
        ? Math.max(
            0,
            results.findIndex((row) => row.selection)
          )
        : 0;
  const Icon = currentPart ? Box : Layers3,
    RowIcon = parts ? Box : Layers3;
  const open = !!rect;
  const blocked = disabled || choices.parts.length + choices.assemblies.length < 2;

  function showGroup(showParts: boolean) {
    setParts(showParts);
    setQuery('');
    setCursor(current);
    if (showParts === currentPart) {
      const segments = assembly.split('/').slice(0, -1);
      setExpanded((old) => new Set([...old, ...segments.map((_, i) => segments.slice(0, i + 1).join('/'))]));
    }
    search.current?.focus();
  }
  function toggle() {
    if (open) {
      setRect(null);
      return;
    }
    showGroup(currentPart);
    setRect(button.current!.getBoundingClientRect());
  }
  function dismiss() {
    setRect(null);
    button.current?.focus();
  }
  function choose(index: number) {
    const row = results[index];
    if (!row) return;
    if (!row.selection) {
      const update = searching ? setCollapsedMatches : setExpanded;
      update((old) => {
        const next = new Set(old);
        if (next.has(row.path)) next.delete(row.path);
        else next.add(row.path);
        return next;
      });
      setCursor(row.id);
      search.current?.focus();
      return;
    }
    dismiss();
    if (row.id !== current) onChange(row.selection);
  }
  useLayoutEffect(() => {
    if (!open) return;
    search.current?.focus();
    const follow = () => setRect(button.current?.getBoundingClientRect() ?? null);
    const outside = (e: Event) => {
      if (!button.current?.contains(e.target as Node) && !popup.current?.contains(e.target as Node))
        setRect(null);
    };
    window.addEventListener('resize', follow);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      window.removeEventListener('resize', follow);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  useEffect(() => {
    if (blocked) setRect(null);
  }, [blocked]);
  useLayoutEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, parts, query]);

  return (
    <>
      <button
        ref={button}
        className="gselect assemblyselect"
        type="button"
        disabled={blocked}
        aria-label={currentPart ? 'Current part' : 'Current assembly'}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={assembly + (configuration ? ' · ' + configuration : '')}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <span className="gselect-label">
          <Icon size={15} className="gselect-mark" aria-hidden="true" />
          <span className="gselect-word">
            {currentGroup.find((m) => m.value === current)?.label ?? name(assembly)}
          </span>
        </span>
        <span className="gselect-chevron" aria-hidden="true">
          ▾
        </span>
      </button>
      {rect &&
        createPortal(
          <div
            ref={popup}
            className="gselect-pop assembly-options"
            role="dialog"
            aria-label="Choose an assembly or part"
            style={{ top: rect.bottom + 6, left: Math.max(8, Math.min(rect.left, window.innerWidth - 388)) }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                dismiss();
              }
            }}
          >
            <div className="model-kinds">
              <button
                aria-label="Assemblies"
                aria-pressed={!parts}
                disabled={!choices.assemblies.length}
                onClick={() => showGroup(false)}
              >
                <Layers3 size={15} />
                Assemblies <small>{choices.assemblies.length}</small>
              </button>
              <button
                aria-label="Parts"
                aria-pressed={parts}
                disabled={!choices.parts.length}
                onClick={() => showGroup(true)}
              >
                <Box size={15} />
                Parts <small>{choices.parts.length}</small>
              </button>
            </div>
            <div className="search">
              <Search size={15} />
              <input
                ref={search}
                type="search"
                role="combobox"
                aria-haspopup="tree"
                aria-expanded="true"
                aria-controls="model-list"
                aria-activedescendant={results[active] ? 'model-option-' + active : undefined}
                aria-label={parts ? 'Search part files' : 'Search assembly files'}
                placeholder={parts ? 'Search parts or folders…' : 'Search assemblies or folders…'}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCollapsedMatches(new Set());
                  setCursor(e.target.value.trim() ? '' : current);
                }}
                onKeyDown={(e) => {
                  const row = results[active];
                  if (!row || e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    choose(active);
                  }
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    const next = results[active + (e.key === 'ArrowDown' ? 1 : -1)];
                    if (next) setCursor(next.id);
                  }
                  // Keep horizontal arrows available for editing a search.
                  if (!query && e.key === 'ArrowRight' && !row.selection) {
                    e.preventDefault();
                    if (!row.expanded) choose(active);
                    else if (results[active + 1]) setCursor(results[active + 1].id);
                  }
                  if (!query && e.key === 'ArrowLeft') {
                    e.preventDefault();
                    if (row.expanded) choose(active);
                    else if (row.parent >= 0) setCursor(results[row.parent].id);
                  }
                }}
              />
            </div>
            <div ref={list} role="tree" id="model-list" aria-label={parts ? 'Parts' : 'Assemblies'}>
              {results.map((row, i) => {
                const Glyph = row.selection ? RowIcon : row.expanded ? FolderOpen : Folder;
                const Chevron = row.expanded ? ChevronDown : ChevronRight;
                return (
                  <button
                    key={row.id}
                    id={'model-option-' + i}
                    role="treeitem"
                    tabIndex={-1}
                    aria-level={row.level}
                    aria-expanded={row.expanded}
                    aria-selected={row.selection ? row.id === current : undefined}
                    className={
                      'gselect-opt' + (row.id === current ? ' chosen' : '') + (i === active ? ' active' : '')
                    }
                    style={{ paddingLeft: 8 + 16 * (row.level - 1) }}
                    title={row.path}
                    onClick={() => choose(i)}
                  >
                    {row.selection ? <span /> : <Chevron size={14} aria-hidden="true" />}
                    <Glyph className="gselect-mark" size={16} aria-hidden="true" />
                    <span>{row.label}</span>
                    {row.id === current && <Check size={15} aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            {!results.length && <p role="status">No matching {parts ? 'parts' : 'assemblies'}</p>}
          </div>,
          document.body
        )}
    </>
  );
}
