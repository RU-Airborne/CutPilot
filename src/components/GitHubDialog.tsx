import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, FolderOpen, Github, LoaderCircle, X } from 'lucide-react';
import type { GitHubStatus, GitRepository, GitSelection } from '../types';
import { GlassSelect } from './GlassSelect';
import PreparationProgress from './PreparationProgress';
import type { PreparationStatus } from '../types';
import RepositoryFiles from './RepositoryFiles';
import GitHubSignIn from './GitHubSignIn';
import { branchColor } from '../branches';

// Repository rows and selection flow adapted from SolidLocker's RepoPicker.
export default function GitHubDialog({
  preparation,
  account,
  onAccount,
  onClose,
  onOpen,
  initial,
  signInOnly = false,
}: {
  preparation?: PreparationStatus | null;
  account: GitHubStatus;
  onAccount: (account: GitHubStatus) => void;
  onClose: () => void;
  onOpen: (source: GitSelection) => Promise<void>;
  initial?: GitSelection;
  signInOnly?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    generation = useRef(0);
  const [repositories, setRepositories] = useState<GitRepository[]>([]),
    [needle, setNeedle] = useState(''),
    [address, setAddress] = useState('');
  const [repo, setRepo] = useState(''),
    [branches, setBranches] = useState<string[]>([]),
    [branch, setBranch] = useState(''),
    [files, setFiles] = useState<string[]>([]),
    [assembly, setAssembly] = useState('');
  const [work, setBusy] = useState(''),
    [error, setError] = useState('');
  const [repositoriesLoading, setRepositoriesLoading] = useState(false),
    [repositoryError, setRepositoryError] = useState('');
  const busy = work || (!repo && repositoriesLoading ? 'Reading your repositories…' : '');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      generation.current++;
      el.close();
    };
  }, []);
  useEffect(() => {
    if (!account.signedIn) return;
    let active = true;
    setRepositoriesLoading(true);
    setRepositoryError('');
    window
      .cutpilot!.githubRepositories()
      .then((rows) => {
        if (active) setRepositories(rows);
      })
      .catch((e) => {
        if (active) setRepositoryError(e.message);
      })
      .finally(() => {
        if (active) setRepositoriesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account.signedIn]);
  async function loadFiles(repository: string, value: string) {
    const sequence = ++generation.current;
    setBranch(value);
    setFiles([]);
    setAssembly('');
    setError('');
    setBusy('Reading assemblies and parts…');
    try {
      const rows = await window.cutpilot!.githubAssemblies(repository, value);
      if (sequence === generation.current) {
        setFiles(rows);
        if (initial?.assembly && rows.includes(initial.assembly)) setAssembly(initial.assembly);
      }
    } catch (e) {
      if (sequence === generation.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (sequence === generation.current) setBusy('');
    }
  }
  async function selectRepo(value: string, preferred = '') {
    const sequence = ++generation.current;
    setRepo(value);
    setBranches([]);
    setFiles([]);
    setAssembly('');
    setError('');
    setBusy('Reading branches…');
    try {
      const rows = await window.cutpilot!.githubBranches(value);
      if (sequence !== generation.current) return;
      if (preferred && !rows.includes(preferred))
        throw new Error(`The branch ${preferred} is not on GitHub. Push it from SolidLocker first.`);
      setBranches(rows);
      const selected = rows.includes(preferred) ? preferred : rows.includes('main') ? 'main' : rows[0];
      if (!selected) throw new Error('This repository has no branches.');
      await loadFiles(value, selected);
    } catch (e) {
      if (sequence === generation.current) {
        setError(e instanceof Error ? e.message : String(e));
        setBusy('');
      }
    }
  }
  useEffect(() => {
    if (account.signedIn && initial) void selectRepo(initial.repository, initial.branch);
  }, [account.signedIn]);
  async function fromFolder() {
    setBusy('Reading project folder…');
    setError('');
    try {
      const selected = await window.cutpilot!.githubCheckout();
      if (selected) await selectRepo(selected.repository, selected.branch);
      else setBusy('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy('');
    }
  }
  async function open() {
    setBusy('Checking for prepared STEP files…');
    setError('');
    try {
      await onOpen({ repository: repo, branch, assembly });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy('');
    }
  }
  function dismiss() {
    void window.cutpilot?.githubCancelSignIn();
    onClose();
  }
  const shown = repositories.filter((r) =>
    `${r.name} ${r.description || ''}`.toLowerCase().includes(needle.toLowerCase().trim())
  );
  return (
    <dialog
      ref={dialog}
      className="modal github-dialog repopickmodal"
      aria-labelledby="github-title"
      onCancel={(e) => {
        if (busy) e.preventDefault();
        else dismiss();
      }}
    >
      <div className="settings-heading">
        <h2 id="github-title">{repo ? 'Choose an assembly or part' : 'Open from GitHub'}</h2>
        <button className="icon-button" aria-label="Close GitHub" disabled={!!busy} onClick={dismiss}>
          <X size={18} />
        </button>
      </div>
      {!account.signedIn ? (
        <GitHubSignIn
          onSignedIn={(value) => {
            onAccount(value);
            if (signInOnly) onClose();
          }}
          onClose={dismiss}
        />
      ) : (
        <>
          {(error || (!repo && repositoryError)) && (
            <p className="error" role="alert">
              {error || repositoryError}
            </p>
          )}
          {!repo ? (
            <div className="repopicker">
              <input
                className="repopicksearch"
                placeholder="Search your repositories…"
                aria-label="Search your repositories"
                value={needle}
                onChange={(e) => setNeedle(e.target.value)}
              />
              <ul className="repopicklist">
                {shown.map((r) => (
                  <li key={r.name}>
                    <button
                      className="repopickitem"
                      disabled={!!busy}
                      onClick={() => void selectRepo(r.name, r.branch)}
                    >
                      <Github size={26} />
                      <span className="repopickbody">
                        <span className="repopickname">
                          <span className="muted">{r.name.split('/')[0]}/</span>
                          <strong>{r.name.split('/')[1]}</strong>
                          {r.private && <span className="repopickprivate">Private</span>}
                        </span>
                        {r.description && <span className="muted small repopickblurb">{r.description}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {!busy && !shown.length && (
                <p className="muted small">
                  {repositories.length
                    ? 'No matching repositories.'
                    : 'No repositories found. You can enter a repository below.'}
                </p>
              )}
              <label className="repo-address">
                Repository URL or owner/name
                <div className="setuprow">
                  <input
                    aria-label="Repository URL or owner/name"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                  <button
                    disabled={!!busy || !address.trim()}
                    onClick={() => void selectRepo(address.trim())}
                  >
                    Open
                  </button>
                </div>
              </label>
              <button className="linkish repopickbrowse" disabled={!!busy} onClick={() => void fromFolder()}>
                <FolderOpen size={15} />
                From SolidLocker folder…
              </button>
            </div>
          ) : (
            <>
              <div className="repo-picker-heading">
                <button
                  className="icon-button"
                  disabled={!!busy}
                  aria-label="Back to repositories"
                  onClick={() => {
                    generation.current++;
                    setRepo('');
                    setError('');
                  }}
                >
                  <ArrowLeft size={17} />
                </button>
                <strong>{repo}</strong>
              </div>
              <div className="github-branch">
                <span className="muted">Branch</span>
                <GlassSelect
                  glyph="branch"
                  className="branchselect"
                  value={branch}
                  ariaLabel="Repository branch"
                  disabled={!!busy}
                  options={branches.map((value) => ({
                    value,
                    label: value,
                    color: branchColor(value, branches),
                  }))}
                  onChange={(value) => void loadFiles(repo, value)}
                />
              </div>
              <RepositoryFiles files={files} selected={assembly} onSelect={setAssembly} />
              {!!assembly && !account.canPrepare && (
                <p className="muted small">
                  CutPilot can open matching STEP files from Team sync. Otherwise, prepare the CAD on Windows
                  and share the .cutpilot project.
                </p>
              )}
            </>
          )}
          {preparation && <PreparationProgress status={preparation} />}
          <div className="modal-actions">
            {busy && !preparation && (
              <span className="muted small" role="status">
                <LoaderCircle size={15} className="spin" />
                {busy}
              </span>
            )}
            <button disabled={!!busy} onClick={dismiss}>
              Cancel
            </button>
            {repo && (
              <button className="primary" disabled={!!busy || !assembly} onClick={() => void open()}>
                {account.canPrepare ? 'Open' : 'Link'} {/\.sldprt$/i.test(assembly) ? 'part' : 'assembly'}
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
