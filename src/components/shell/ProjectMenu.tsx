// Adapted from SolidLocker RepoMenu, GPL-3.0.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, FileSpreadsheet, Folder, FolderOpen, Github, Save, Upload, X } from 'lucide-react';
import type { Project, RecentProject } from '../../types';
export function ProjectMenu({
  project,
  recent,
  disabled,
  onPick,
  onForget,
  onImport,
  onOpen,
  onGitHub,
  onSaveAs,
  onBom,
  onShowFolder,
}: {
  project: Project;
  recent: RecentProject[];
  disabled: boolean;
  onPick: (entry: RecentProject) => void;
  onForget: (id: string) => void;
  onImport: () => void;
  onOpen: () => void;
  onGitHub: () => void;
  onSaveAs: () => void;
  onBom: () => void;
  onShowFolder: () => void;
}) {
  const [open, setOpen] = useState(false),
    [rect, setRect] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null),
    popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const follow = () => setRect(button.current?.getBoundingClientRect() ?? null);
    follow();
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (event: MouseEvent) => {
      if (!button.current?.contains(event.target as Node) && !popup.current?.contains(event.target as Node))
        setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const items = [...popup.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],
          index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
        ]?.focus();
      }
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const choose = (fn: () => void) => {
    setOpen(false);
    fn();
  };
  const current = recent.find((r) =>
    r.git
      ? !!project.gitSource &&
        r.git.repository.toLowerCase() === project.gitSource.repository.toLowerCase() &&
        r.git.branch === project.gitSource.branch &&
        r.git.assembly === project.gitSource.assembly &&
        r.git.configuration === project.gitSource.configuration
      : !project.gitSource && r.source === project.source && r.importedAt === project.importedAt
  );
  const others = recent.filter((r) => r.id !== current?.id);
  const title = project.gitSource
    ? project.gitSource.repository.split('/').pop()
    : project.parts.length
      ? project.name
      : 'Open a project';
  const action = (label: string, icon: React.ReactNode, fn: () => void, unavailable = false) => (
    <button role="menuitem" className="repopop-browse" disabled={unavailable} onClick={() => choose(fn)}>
      <span className="repopop-browseicon">{icon}</span>
      {label}
    </button>
  );
  return (
    <>
      <button
        ref={button}
        className="crumb"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-label="Project menu"
        aria-haspopup="menu"
        aria-expanded={open}
        title={project.gitSource?.repository || 'Open or switch project'}
      >
        <Folder className="crumbicon" size={17} />
        <span className="crumbword">{title}</span>
        <ArrowLeftRight className="crumbswap" size={14} />
      </button>
      {open &&
        rect &&
        createPortal(
          <div
            ref={popup}
            className="repopop"
            role="menu"
            aria-label="Projects"
            style={{
              top: rect.bottom + 6,
              left: Math.max(8, Math.min(rect.left, window.innerWidth - 388)),
              width: 380,
            }}
          >
            {others.length > 0 && (
              <>
                <p className="repopop-head muted small">Opened before</p>
                {others.map((entry) => (
                  <div key={entry.id} className="repopop-row">
                    <button
                      role="menuitem"
                      className="repopop-item"
                      onClick={() => choose(() => onPick(entry))}
                      title={entry.filePath || entry.source}
                    >
                      <span className="repopop-name">{entry.name}</span>
                      <span className="repopop-path muted small">
                        {entry.git
                          ? `${entry.git.repository} · ${entry.git.branch}`
                          : entry.filePath || entry.source}
                      </span>
                    </button>
                    <button
                      className="repopop-forget"
                      onClick={() => onForget(entry.id)}
                      aria-label={`Forget ${entry.name}`}
                      title="Remove from this list. Project files stay in place."
                    >
                      <X size={14} />
                    </button>
                  </div>
                ))}
                <div className="repopop-rule" />
              </>
            )}
            {action(
              document.documentElement.dataset.platform === 'windows'
                ? 'Import STEP or SLDPRT…'
                : 'Import STEP…',
              <Upload size={17} />,
              onImport
            )}
            {action('Open another project…', <FolderOpen size={17} />, onOpen)}
            {action('Choose another repository from GitHub…', <Github size={17} />, onGitHub)}
            <div className="repopop-rule" />
            {action(
              'Save project as…',
              <Save size={17} />,
              onSaveAs,
              !project.parts.length && !project.gitSource
            )}
            {action('Import parts list…', <FileSpreadsheet size={17} />, onBom, !project.parts.length)}
            {current?.filePath && action('Show in File Explorer', <FolderOpen size={17} />, onShowFolder)}
          </div>,
          document.body
        )}
    </>
  );
}
