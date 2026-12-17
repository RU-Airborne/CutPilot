import { useMemo, useState } from 'react';
import { Box, ChevronDown, ChevronRight, Folder, FolderOpen, Layers3, Search, X } from 'lucide-react';
import { repositoryTree, type RepositoryNode } from '../repositoryTree';

export default function RepositoryFiles({
  files,
  selected,
  onSelect,
}: {
  files: string[];
  selected: string;
  onSelect: (path: string) => void;
}) {
  const [query, setQuery] = useState(''),
    [expanded, setExpanded] = useState<Set<string>>(new Set());
  const nodes = useMemo(() => repositoryTree(files, query), [files, query]);
  function toggle(path: string) {
    setExpanded((old) => {
      const next = new Set(old);
      next.has(path) ? next.delete(path) : next.add(path);
      return next;
    });
  }
  function rows(nodes: RepositoryNode[], depth = 0) {
    return (
      <ul>
        {nodes.map((node) => {
          const open = !!query.trim() || expanded.has(node.path),
            Icon = node.folder ? (open ? FolderOpen : Folder) : /\.sldasm$/i.test(node.name) ? Layers3 : Box;
          return (
            <li key={node.path}>
              <button
                type="button"
                className={'repository-file' + (!node.folder && selected === node.path ? ' selected' : '')}
                style={{ paddingLeft: 10 + depth * 16 }}
                aria-expanded={node.folder ? open : undefined}
                aria-pressed={node.folder ? undefined : selected === node.path}
                title={node.path}
                onClick={() => (node.folder ? toggle(node.path) : onSelect(node.path))}
              >
                {node.folder ? (
                  open ? (
                    <ChevronDown size={13} />
                  ) : (
                    <ChevronRight size={13} />
                  )
                ) : (
                  <span className="file-indent" />
                )}
                <Icon size={15} />
                <span>{node.name}</span>
              </button>
              {node.folder && open && rows(node.children, depth + 1)}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <div className="repository-browser">
      <div className="search">
        <Search size={15} />
        <input
          aria-label="Search repository files"
          placeholder="Search assemblies and parts…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="icon-button"
            aria-label="Clear file search"
            onClick={() => setQuery('')}
          >
            <X size={13} />
          </button>
        )}
      </div>
      <div className="repository-file-tree" role="group" aria-label="Repository folders and SolidWorks files">
        {nodes.length ? rows(nodes) : <p>No matching files</p>}
      </div>
      <div className="repository-selection" title={selected}>
        {selected || 'Select an assembly or part'}
      </div>
    </div>
  );
}
