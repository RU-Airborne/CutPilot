import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { useTeamTiming } from './TeamSyncSettings';
import { syncReport } from '../teamReport';
import { withSubassemblyCuts } from '../subassemblies';
import {
  compatible,
  PlacementMismatch,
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

type Mode = 'check' | 'step' | 'share' | 'join' | 'sync';
type Publish = { sheet?: string };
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
  googleSignedIn: boolean;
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
  googleSignedIn,
  paused,
  signIn,
}: Props) {
  const source = project.gitSource!,
    base = project.teamBase;
  const { poll, delay } = useTeamTiming();
  const waitingForEdit = useRef(false);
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
  const [reportIssue, setReportIssue] = useState('');
  const [link, setLink] = useState('');
  const stepPref = pref + '.step';
  const [shareStep, setShareStep] = useState(() => localStorage.getItem(stepPref) !== 'off');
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
      if (mode === 'step') {
        if (blocked || !remote?.stepBytes) return;
        const response = await api.shareStep(source, remote.head);
        const result = await api.productionRead(source);
        setRemote(result);
        if (response.conflict && !result.stepShared)
          throw new Error('Team data changed. Review the latest status and try sharing STEP files again.');
        if (!result.stepShared) throw new Error('Could not verify the shared STEP files. Check for CAD updates.');
        setError('');
        return;
      }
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
        // Consult the latest head on every retry, including background sync.
        const sendStep = !!result.stepBytes && !result.stepShared && localStorage.getItem(stepPref) !== 'off';
        if (mode === 'share' && other && !equal({ ...local!, updatedAt: other.updatedAt }, other))
          throw new Error(
            'A teammate shared different tracking data. Review your local edits before loading the team version.'
          );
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
          const loadShared = async (candidate: Project) => {
            try {
              return receive(candidate, other!, models);
            } catch (e) {
              if (!(e instanceof PlacementMismatch) || !result.stepShared) throw e;
              const shared = applyTaperMode(
                validateProject(await api.githubPrepare(source, other!.commit, true)),
                savedTaperMode()
              );
              if (shared.partialImport || shared.exportBlocked || needsPreparation(shared))
                throw new Error('The shared STEP export is incomplete. Check for CAD updates.');
              const matched = receive(shared, other!, models);
              return {
                ...candidate,
                parts: matched.parts,
                assemblyCopies: matched.assemblyCopies,
                cutHistory: matched.cutHistory,
                cutEvents: matched.cutEvents,
                teamBase: other,
              };
            }
          };
          if (other!.commit !== source.preparedCommit && !equal(other!.files, local!.files)) {
            // Reconstruct the old geometry from the pinned GitHub commit so the
            // normal outline comparison can safely carry cuts onto new CAD.
            const old = validateProject(await api.githubPrepare(source, other!.commit));
            const previous = await loadShared(applyTaperMode(old, savedTaperMode()));
            updated = reconcileGitProject(applyGitSnapshot(previous, source), project);
            updated = { ...updated, importedAt: project.importedAt, teamBase: other };
          } else updated = await loadShared(project);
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
        if (publish && sharedId && googleSignedIn) {
          try {
            await api.googleReport(sharedId, updated, 'ensure');
          } catch (e) {
            setReportIssue(e instanceof Error ? e.message : String(e));
          }
        }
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
  // A fast switch can beat the scheduled team write. Finish the opted-in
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
    const run = () => {
      if (!waitingForEdit.current) void operate.current(enabled && base && !blocked ? 'sync' : 'check');
    };
    if (!blocked || !enabled) run();
    const timer = setInterval(() => {
      if (!blocked || !enabled) run();
    }, Number(poll.value));
    window.addEventListener('online', run);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', run);
    };
  }, [enabled, signedIn, paused, blocked, !!base, poll.value]);
  // Start the timer on the first pending edit. Continued cutting should
  // not postpone a batch indefinitely. operate.current uses the latest edits.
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
    waitingForEdit.current = true;
    const timer = setTimeout(() => {
      waitingForEdit.current = false;
      void operate.current('sync');
    }, Number(delay.value));
    return () => {
      waitingForEdit.current = false;
      clearTimeout(timer);
    };
  }, [
    delay.value,
    signedIn,
    paused,
    busy,
    error,
    enabled,
    dirty,
    blocked,
    project.teamSheetId,
    remote?.spreadsheetId,
    !!base,
  ]);
  const active = enabled && !!base;
  const watching =
    active &&
    googleSignedIn &&
    signedIn &&
    !!project.teamSheetId &&
    !project.googleSheet &&
    !blocked &&
    !pending &&
    !paused;
  useEffect(() => {
    if (!watching) {
      setReportIssue('');
      return;
    }
    let cancelled = false,
      reading = false;
    const check = async () => {
      if (reading || cancelled) return;
      reading = true;
      try {
        if (running.current) await running.current;
        if (cancelled || running.current) return;
        const start = latest.current;
        const current = () => !cancelled && !running.current && start === latest.current;
        const result = await syncReport(window.cutpilot!, start, current);
        if (!result || !current()) return;
        const accepted = result.team;
        if (accepted) {
          const combined = merge(start.teamBase!, snapshot(start), accepted);
          const updated = receive(start, combined);
          setProject((p) => (p === start ? { ...updated, teamBase: accepted, reportSeed: undefined } : p));
        }
        setReportIssue(result.message);
      } catch (e) {
        if (!cancelled) setReportIssue(e instanceof Error ? e.message : String(e));
      } finally {
        reading = false;
      }
    };
    void check();
    const timer = setInterval(check, 15000);
    window.addEventListener('online', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener('online', check);
    };
  }, [watching, project.teamSheetId, project.reportSeed?.id, revision, setProject]);
  const joining = !active && !!remote?.assembly;
  const label =
    error || reportIssue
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
    setShow(true);
    void operate.current('check');
  }
  function submit() {
    if (!active && !remote) {
      void operate.current('check');
      return;
    }
    const sheet = remote?.spreadsheetId || sheetId(link);
    void operate.current(active ? 'sync' : joining ? 'join' : 'share', { sheet });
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
        className={'barbtn team-button' + (error || reportIssue ? ' issue' : '')}
        title={error || reportIssue || 'Manage shared cuts for ' + source.branch + ' on GitHub'}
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
          )}
          {(remote?.spreadsheetId || link) && (
            <p>
              Continuing shares this spreadsheet link with the repository. Google still controls access. When
              signed in to Google, CutPilot reuses this model’s tab or creates it if missing.
            </p>
          )}
          <div className="team-option">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={shareStep}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  localStorage.setItem(stepPref, enabled ? 'on' : 'off');
                  setShareStep(enabled);
                }}
              />
              Share STEP files automatically
            </label>
            {signedIn &&
              !blocked &&
              remote &&
              (remote.stepShared ? (
                <span>STEP files are available. Part placements are checked when loading team cuts.</span>
              ) : remote.stepBytes ? (
                <>
                  <span>Ready to share · {(remote.stepBytes / 1048576).toFixed(1)} MB</span>
                  {!active && (
                    <>
                      <button disabled={busy || paused} onClick={() => void operate.current('step')}>
                        Share STEP files only
                      </button>
                      <span>Anyone with repository access can open the model. Cuts and Sheets stay unchanged.</span>
                    </>
                  )}
                </>
              ) : project.sourceWarnings?.some((s) => /rebuild incomplete|did not rebuild/i.test(s)) ? (
                <span>Resolve the SolidWorks rebuild warnings before sharing STEP files.</span>
              ) : (
                <>
                  {remote.stepOutdated && <span>The shared STEP files are for an older CAD revision.</span>}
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
                </>
              ))}
          </div>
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
                : 'GitHub will track cuts. Keep the spreadsheet link above to import edits from the same tab. Preview differences in Cut tracker before publishing.'}
            </p>
          )}
          {reportIssue && (
            <p role="alert" className="github-error">
              Google Sheets · {reportIssue}
            </p>
          )}
          {error && (
            <p role="alert" className="github-error">
              {error}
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
                disabled={busy || paused || blocked || pending || invalidLink}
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
