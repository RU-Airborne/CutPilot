import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { withSubassemblyCuts } from '../subassemblies';
import {
  compatible,
  equal,
  merge,
  receive,
  snapshot,
  type Remote,
  type Assembly,
  type ChildAssembly,
} from '../production';
import { needsPreparation, sourceIdentity, applyGitSnapshot, reconcileGitProject } from '../github';
import { applyTaperMode, savedTaperMode } from '../taper';
import { validateProject } from '../model';
import { saveWorkspace } from '../storage';
import type { Project } from '../types';

type Mode = 'check' | 'share' | 'join' | 'sync';
type Publish = { sheet?: string; step: boolean };
const sheetUrl = (id?: string) => (id ? 'https://docs.google.com/spreadsheets/d/' + id + '/edit' : '');
function sheetId(value: string) {
  return value
    .trim()
    .match(/^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,150})(?:[/?#]|$)/)?.[1];
}
type Props = {
  beforeSwitch: React.Ref<() => Promise<Project | undefined>>;
  prepareStep?: () => Promise<void>;
  draft?: string;
  project: Project;
  setProject: React.Dispatch<React.SetStateAction<Project>>;
  signedIn: boolean;
  paused: boolean;
  signIn: () => void;
};
export default function TeamTracking({
  beforeSwitch,
  prepareStep,
  draft,
  project,
  setProject,
  signedIn,
  paused,
  signIn,
}: Props) {
  const source = project.gitSource!,
    base = project.teamBase;
  const pref =
    'cutpilot.team.' +
    JSON.stringify([
      source.repository.toLowerCase(),
      source.branch,
      source.assembly,
      source.configuration || '',
    ]);
  const [enabled, enable] = useState(() => !!base && localStorage.getItem(pref) === 'on');
  const [remote, setRemote] = useState<Remote>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [link, setLink] = useState(''),
    [stepCommit, setStepCommit] = useState('');
  const pending = !!(project.pendingCuts?.length || project.pendingPartUpdates?.length);
  const invalidLink = !remote?.spreadsheetId && !!link.trim() && !sheetId(link);
  const dialog = useRef<HTMLDialogElement>(null),
    running = useRef<Promise<Project | undefined> | null>(null),
    latest = useRef(project);
  latest.current = project;
  useEffect(() => {
    if (show) dialog.current?.showModal();
  }, [show]);
  const blocked =
    project.parts.some((p) => !p.git) ||
    needsPreparation(project) ||
    !!project.partialImport ||
    !!project.exportBlocked ||
    !project.parts.length;
  const [localChildren, setLocalChildren] = useState<ChildAssembly[]>();
  const revision = source.preparedCommit;
  useEffect(() => {
    if (blocked || base || !/\.sldasm$/i.test(source.assembly)) return;
    let active = true;
    const request = window.cutpilot?.subassemblyCuts?.(source);
    request
      ?.then((rows) => {
        if (active) setLocalChildren(rows);
      })
      .catch(() => {
        if (active) setError('Could not read locally saved assembly counts.');
      });
    return () => {
      active = false;
    };
  }, [revision, blocked, !!base]);
  useEffect(() => {
    if (blocked || paused || project.googleSheet || (!localChildren && !remote?.children)) return;
    const children = [...((!base && localChildren) || []), ...(remote?.children ?? [])];
    if (!children.length && !project.parts.some((p) => p.subassemblyCut)) return;
    const updated = withSubassemblyCuts(project, children);
    if (updated !== project) setProject((p) => (p === project ? updated : p));
  }, [project, localChildren, remote, paused, blocked, base, setProject]);
  const dirty = enabled && !!base && !blocked && !equal(snapshot(project), base);
  async function perform(mode: Mode, publish?: Publish): Promise<Project | undefined> {
    const api = window.cutpilot;
    if (!signedIn || !api?.productionRead || paused) return;
    setBusy(true);
    try {
      if (mode !== 'check' && (blocked || pending))
        throw new Error('Finish CAD preparation and sync pending Google Sheets changes first.');
      const local = mode === 'check' ? null : snapshot(project);
      if (local) await saveWorkspace(project);
      for (let retry = 0; retry < 4; retry++) {
        const result = await api.productionRead(source);
        setRemote(result);
        if (mode === 'check') {
          if (result.spreadsheetId && result.spreadsheetId !== project.teamSheetId) {
            setProject((p) =>
              sourceIdentity(p) === sourceIdentity(project) ? { ...p, teamSheetId: result.spreadsheetId } : p
            );
          }
          setError('');
          return;
        }
        const other = result.assembly;
        if (publish?.sheet && result.spreadsheetId && publish.sheet !== result.spreadsheetId)
          throw new Error(
            'A teammate already shared a different spreadsheet. Check the team link before continuing.'
          );
        const sharedId = result.spreadsheetId || (publish ? publish.sheet : project.teamSheetId);
        const sendStep = !!publish?.step && !result.stepShared;
        if (mode === 'share' && other)
          throw new Error('A teammate has already shared this model. Load their version to join.');
        if (mode !== 'share' && !other)
          throw new Error('The shared model is no longer available. Save a copy before starting again.');
        let next: Assembly = local!,
          updated = project;
        if (mode === 'join') {
          const models = new Map<string, Project>();
          for (const row of other!.parts) {
            const commit = row.prior?.commit;
            if (
              !row.previous ||
              !commit ||
              models.has(commit) ||
              project.parts.some((p) => p.id === row.id && p.previousCut?.revision === row.prior?.revision)
            )
              continue;
            if (models.size >= 8) throw new Error('Finish previous cut comparisons before joining.');
            models.set(commit, validateProject(await api.githubPrepare(source, commit)));
          }
          if (other!.commit !== source.preparedCommit && !equal(other!.files, local!.files)) {
            // Reconstruct the old geometry from the pinned GitHub commit so the
            // normal outline comparison can safely carry cuts onto new CAD.
            const old = validateProject(await api.githubPrepare(source, other!.commit));
            const previous = receive(applyTaperMode(old, savedTaperMode()), other!, models);
            updated = reconcileGitProject(applyGitSnapshot(previous, source), project);
            updated = { ...updated, importedAt: project.importedAt, teamBase: other };
          } else updated = receive(project, other!, models);
        } else {
          if (base && other) {
            if (other.commit !== source.preparedCommit && base.commit !== other.commit)
              throw new Error('Shared CAD has changed. Check for updates before syncing.');
            next = merge(base, local!, other);
          }
          const changed = !other || !equal({ ...next, updatedAt: other.updatedAt }, other);
          next = changed ? { ...next, updatedAt: new Date().toISOString() } : other!;
          updated = receive(project, next);
          if (changed || sendStep || result.needsReadme || (!result.spreadsheetId && sharedId)) {
            const write = await api.productionWrite(source, result.head, next, sharedId, sendStep);
            if (write.conflict) continue;
          }
          setRemote({
            ...result,
            assembly: next,
            spreadsheetId: sharedId,
            stepShared: result.stepShared || sendStep,
          });
        }
        if (sourceIdentity(latest.current) !== sourceIdentity(project)) return;
        if (mode !== 'sync' && (needsPreparation(latest.current) || !equal(snapshot(latest.current), local)))
          throw new Error('The local project changed during sync. Check your edits and try again.');
        const withSheet = (p: Project) => ({ ...p, googleSheet: undefined, teamSheetId: sharedId });
        if (mode !== 'sync' || !equal(base, updated.teamBase) || sharedId !== project.teamSheetId) {
          const team = updated.teamBase!;
          // Preserve edits made while the request was in flight. The next pass
          // merges them with any remote changes using the same event IDs.
          setProject((current) => {
            if (sourceIdentity(current) !== sourceIdentity(project)) return current;
            if (current === project) return withSheet(updated);
            if (needsPreparation(current) || !equal(snapshot(current), local)) {
              if (mode !== 'sync') return current;
              try {
                const rebased = merge(local!, snapshot(current), team);
                if (!needsPreparation(current) && compatible(rebased, snapshot(current)))
                  return withSheet({ ...receive(current, rebased), teamBase: team });
              } catch {
                /* Retry from the original base with current edits. */
              }
              return current;
            }
            return withSheet({ ...updated, gitSource: current.gitSource });
          });
        }
        if (mode !== 'sync') {
          localStorage.setItem(pref, 'on');
          enable(true);
        }
        if (publish) dialog.current?.close();
        setError('');
        return withSheet(updated);
      }
      throw new Error('Several teammates are updating this project. Try again shortly.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const operate = useRef(perform);
  operate.current = (mode, publish) => {
    if (!running.current)
      running.current = perform(mode, publish).finally(() => {
        running.current = null;
      });
    return running.current;
  };
  // A fast switch can beat the debounced team write. Finish the opted-in
  // tracker's pending edits before the next assembly reads its branch.
  useImperativeHandle(beforeSwitch, () => async () => {
    if (!dirty || !signedIn || error || paused) return;
    const sync = operate.current;
    if (running.current) {
      const result = await running.current;
      if (result && equal(snapshot(result), snapshot(project))) return result;
    }
    return sync('sync');
  });
  useEffect(() => {
    if (!signedIn || paused) return;
    const run = () => void operate.current(enabled && base && !blocked ? 'sync' : 'check');
    if (!blocked || !enabled) run();
    const timer = setInterval(() => {
      if (!blocked || !enabled) run();
    }, 30000);
    window.addEventListener('online', run);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', run);
    };
  }, [enabled, signedIn, paused, blocked, !!base]);
  const state = dirty ? JSON.stringify(snapshot(project)) : '';
  useEffect(() => {
    if (
      !signedIn ||
      paused ||
      busy ||
      error ||
      !enabled ||
      !base ||
      blocked ||
      (!dirty && (!project.teamSheetId || remote?.spreadsheetId))
    )
      return;
    const timer = setTimeout(() => void operate.current('sync'), 1500);
    return () => clearTimeout(timer);
  }, [
    signedIn,
    paused,
    busy,
    error,
    enabled,
    state,
    blocked,
    project.teamSheetId,
    remote?.spreadsheetId,
    !!base,
  ]);
  const active = enabled && !!base;
  const joining = !active && !!remote?.assembly;
  const label = error
    ? 'Sync issue'
    : active && (!signedIn || blocked || dirty)
      ? !signedIn
        ? 'Sign in'
        : blocked
          ? 'Cuts on hold'
          : 'Pending'
      : 'Team sync';
  function open() {
    const known = project.googleSheet?.spreadsheetId || project.teamSheetId;
    const recent =
      project.trackerUrl || localStorage.getItem('cutpilot.sheet.' + source.repository.toLowerCase()) || '';
    setLink(known ? sheetUrl(known) : (draft ?? sheetUrl(sheetId(recent))));
    setStepCommit('');
    setShow(true);
    if (!active) void operate.current('check');
  }
  function submit() {
    if (!active && !remote) {
      void operate.current('check');
      return;
    }
    const sheet = joining ? undefined : remote?.spreadsheetId || sheetId(link);
    void operate.current(active ? 'sync' : joining ? 'join' : 'share', {
      sheet,
      step: !joining && !!stepCommit && stepCommit === source.preparedCommit,
    });
  }
  function leave() {
    localStorage.removeItem(pref);
    enable(false);
    setProject((p) => ({ ...p, teamBase: undefined }));
    setError('');
    dialog.current?.close();
  }
  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-expanded={show}
        className={'barbtn team-button' + (error ? ' issue' : '')}
        title={error || 'Manage shared cuts for ' + source.branch + ' on GitHub'}
        onClick={open}
      >
        <Users size={15} />
        {label}
      </button>
      {show && (
        <dialog
          onClose={() => setShow(false)}
          className="modal team-dialog"
          ref={dialog}
          aria-label="Team sync"
        >
          <h2>Team sync</h2>
          <p>
            {source.repository} · {source.branch} · {source.assembly}
          </p>
          <p>
            Cut counts and warnings apply to <strong>{source.branch}</strong>. Everyone with repository access
            can read labels, materials, comments and cut history, including recorded names or emails.
          </p>
          {remote?.spreadsheetId ? (
            <div className="team-option">
              Team spreadsheet
              <input
                type="url"
                aria-label="Team spreadsheet"
                readOnly
                value={sheetUrl(remote.spreadsheetId)}
              />
            </div>
          ) : (
            !joining && (
              <label className="team-option">
                Google Sheets link (optional)
                <input
                  type="url"
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                />
                {invalidLink && <span role="alert">Enter a Google Sheets link or leave this blank.</span>}
              </label>
            )
          )}
          {(remote?.spreadsheetId || (!joining && link)) && (
            <p>
              The repository shares one spreadsheet ID across branches. Google still controls access. Each
              branch has separate report tabs.
            </p>
          )}
          {remote?.stepShared ? (
            <p>STEP files are shared for this CAD version.</p>
          ) : (
            !joining &&
            !blocked &&
            signedIn &&
            remote &&
            (remote.stepBytes ? (
              <div className="team-option">
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={!!stepCommit && stepCommit === source.preparedCommit}
                    onChange={(e) => setStepCommit(e.target.checked ? source.preparedCommit : '')}
                  />
                  Include STEP files ({(remote.stepBytes / 1048576).toFixed(1)} MB)
                </label>
                <span>
                  Repository readers can reuse this geometry without SolidWorks. Files and embedded metadata
                  remain in Git history.
                </span>
              </div>
            ) : (
              <div className="team-option">
                <span>
                  Sharing STEP requires a complete SolidWorks export on Windows, up to 16 MB compressed.
                </span>
                {prepareStep && (
                  <button
                    disabled={busy || paused}
                    onClick={() => {
                      dialog.current?.close();
                      void prepareStep();
                    }}
                  >
                    Prepare STEP files in SolidWorks
                  </button>
                )}
              </div>
            ))
          )}
          {active && (
            <p>Changes sync automatically. Last shared update {new Date(base.updatedAt).toLocaleString()}.</p>
          )}
          {blocked && (
            <p>Waiting for complete CAD. Local cut edits stay on this device until preparation succeeds.</p>
          )}
          {project.googleSheet && (
            <p>
              {pending
                ? 'Sync pending Google Sheets edits first.'
                : 'Continuing switches live Sheets sync to GitHub. Publish reports and preview edits in Cut tracker.'}
            </p>
          )}
          {error && (
            <p role="alert" className="github-error">
              {error}
            </p>
          )}
          {!active && remote?.assembly && (
            <p>
              Joining loads the team’s data in place of your local tracking details. Save a separate project
              copy first if needed.
            </p>
          )}
          <div className="modal-actions">
            <button onClick={() => dialog.current?.close()}>Close</button>
            {active && (
              <button disabled={busy} onClick={leave}>
                Stop syncing here
              </button>
            )}
            {!signedIn ? (
              <button
                onClick={() => {
                  dialog.current?.close();
                  signIn();
                }}
              >
                Sign in to GitHub
              </button>
            ) : (
              <button
                className="primary"
                disabled={busy || paused || blocked || pending || (!joining && invalidLink)}
                onClick={submit}
              >
                {busy
                  ? 'Checking…'
                  : active
                    ? 'Sync now'
                    : !remote
                      ? 'Check GitHub'
                      : remote.assembly
                        ? 'Load team version'
                        : 'Share on GitHub'}
              </button>
            )}
          </div>
        </dialog>
      )}
    </>
  );
}
