import { withMaterials } from '../materials';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Github, Users, X } from 'lucide-react';
import TeamSheets, { type SheetControls } from './TeamSheets';
import { applySheetSnapshot, sheetPartKey, withRepositorySheet } from '../sheets';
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
import { validateProject } from '../model';
import { saveWorkspace } from '../storage';
import type { Project } from '../types';

const cutConflict = 'Local cut counts differ. Save a copy before using the team’s counts.';
type Mode = 'start' | 'check' | 'step' | 'share' | 'join' | 'sync';
type Props = {
  beforeSwitch: React.Ref<() => Promise<Project | undefined>>;
  prepareStep?: () => Promise<void>;
  checkingCad: boolean;
  project: Project;
  setProject: React.Dispatch<React.SetStateAction<Project>>;
  signedIn: boolean;
  sheets: SheetControls;
  paused: boolean;
  signIn: () => void;
};
export default function TeamTracking({
  beforeSwitch,
  prepareStep,
  checkingCad,
  project,
  setProject,
  signedIn,
  sheets,
  paused,
  signIn,
}: Props) {
  const googleSignedIn = sheets.account.signedIn;
  const source = project.gitSource,
    base = project.teamBase;
  const { poll, delay } = useTeamTiming();
  const waitingForEdit = useRef(false);
  const pref = source
    ? 'cutpilot.team.' +
      JSON.stringify([
        source.repository.toLowerCase(),
        source.branch,
        source.assembly,
        source.configuration || '',
      ])
    : '';
  const [enabled, enable] = useState(() => !!source && localStorage.getItem(pref) !== 'off');
  const [remote, storeRemote] = useState<Remote & { checkedCommit?: string }>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  function setRemote(result: Remote) {
    storeRemote({ ...result, checkedCommit: source?.commit });
  }
  const [show, setShow] = useState(false);
  const [reportIssue, setReportIssue] = useState('');
  const [sheetIssue, setSheetIssue] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const stepPref = pref + '.step';
  const [shareStep, setShareStep] = useState(() => localStorage.getItem(stepPref) !== 'off');
  const pending = !!(project.pendingCuts?.length || project.pendingPartUpdates?.length);
  const dialog = useRef<HTMLDialogElement>(null),
    running = useRef<Promise<Project | undefined> | null>(null),
    latest = useRef(project);
  latest.current = project;
  useEffect(() => {
    if (show) dialog.current?.showModal();
  }, [show]);
  const blocked =
    !source ||
    project.parts.some((p) => !p.git) ||
    needsPreparation(project) ||
    !!project.partialImport ||
    !!project.exportBlocked ||
    !project.parts.length;
  const [localChildren, setLocalChildren] = useState<ChildAssembly[]>();
  const revision = source?.preparedCommit;
  const automaticStep = useRef<string>();
  const [stepCheck, checkAfterStep] = useState(0);
  const rebuildWarning = project.sourceWarnings?.some((s) => /rebuild incomplete|did not rebuild/i.test(s));
  const active = !!source && enabled && !!base;
  const missingStep = remote?.checkedCommit === revision && remote?.stepBytes === 0 && !remote.stepShared;
  // A saved project may have current profiles but no transferable STEP bundle.
  // Only the connected assembly can start SolidWorks. Try once per revision and
  // re-read the team head and STEP status before publishing the prepared data.
  useEffect(() => {
    if (
      !active ||
      !signedIn ||
      !shareStep ||
      !missingStep ||
      !revision ||
      !prepareStep ||
      blocked ||
      rebuildWarning ||
      checkingCad ||
      paused ||
      busy ||
      error ||
      automaticStep.current === revision
    )
      return;
    automaticStep.current = revision;
    void prepareStep().then(() => checkAfterStep((n) => n + 1));
  }, [
    active,
    signedIn,
    shareStep,
    missingStep,
    revision,
    prepareStep,
    blocked,
    rebuildWarning,
    checkingCad,
    paused,
    busy,
    error,
  ]);
  useEffect(() => {
    if (!source || blocked || base || !/\.sldasm$/i.test(source.assembly)) return;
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
  async function findSheet(id: string) {
    if (!source || !googleSignedIn || blocked || base || project.googleSheet?.spreadsheetId === id) return;
    const result = await window.cutpilot!.googleFind(id, source);
    if (
      result?.link.spreadsheetId === id &&
      project.parts.some(
        (part) => part.included && result.link.keys.includes(sheetPartKey(part.id, part.revision))
      )
    )
      return result;
  }
  async function followSheet(result: Remote) {
    const id = result.spreadsheetId;
    if (!source) return;
    if (!id && !result.spreadsheetUnlinked && !project.teamSheetId) {
      setSheetIssue('');
      return;
    }
    if (pending) {
      if (project.googleSheet?.spreadsheetId !== id)
        setSheetIssue('Sync pending edits to the previous spreadsheet before switching links.');
      return;
    }
    const sameLink = (p: Project) =>
      sourceIdentity(p) === sourceIdentity(project) &&
      p.googleSheet?.spreadsheetId === project.googleSheet?.spreadsheetId &&
      p.teamSheetId === project.teamSheetId &&
      !p.pendingCuts?.length &&
      !p.pendingPartUpdates?.length;
    // Drop stale tab IDs even if the new file needs Google sign-in or a new section.
    setProject((p) => (sameLink(p) ? withRepositorySheet(p, id) : p));
    setSheetIssue('');
    if (!id) return;
    try {
      const snapshot = await findSheet(id);
      if (!snapshot) return;
      setProject((p) =>
        sourceIdentity(p) === sourceIdentity(project) &&
        p.teamSheetId === id &&
        !p.googleSheet &&
        !p.teamBase &&
        p.parts === project.parts &&
        !needsPreparation(p)
          ? applySheetSnapshot(p, snapshot, true)
          : p
      );
    } catch (e) {
      setSheetIssue(e instanceof Error ? e.message : String(e));
    }
  }
  async function perform(mode: Mode, publish = false): Promise<Project | undefined> {
    const automaticStart = mode === 'start';
    const api = window.cutpilot;
    if (!source || !signedIn || !api?.productionRead || paused) return;
    setBusy(true);
    try {
      if (mode === 'step') {
        if (blocked || !remote?.stepBytes) return;
        const response = await api.shareStep(source, remote.head);
        const result = await api.productionRead(source);
        setRemote(result);
        if (response.conflict && !result.stepShared)
          throw new Error('Team data changed. Review the latest status and try sharing STEP files again.');
        if (!result.stepShared)
          throw new Error('Could not verify the shared STEP files. Check for CAD updates.');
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
          await followSheet(result);
          setError('');
          return;
        }
        const other = result.assembly;
        if (automaticStart) {
          if (
            localStorage.getItem(pref) === 'off' ||
            sourceIdentity(latest.current) !== sourceIdentity(project)
          )
            return;
          // A personal link must never be published by opening a repository.
          if (project.googleSheet && !result.spreadsheetId && !result.spreadsheetUnlinked)
            throw new Error('Share or unlink the local spreadsheet before syncing this assembly.');
          if (project.googleSheet && project.googleSheet.spreadsheetId !== result.spreadsheetId) {
            await followSheet(result);
            return;
          }
          if (!project.googleSheet && result.spreadsheetId !== project.teamSheetId)
            setProject((p) => (p === project ? withRepositorySheet(p, result.spreadsheetId) : p));
          // No common baseline exists yet. Never replace unsynced cuts just because
          // this device discovered an existing team tracker.
          if (
            other &&
            local!.parts.some(
              (row) =>
                row.cut > (row.subassemblyCut ?? 0) &&
                !other.parts.some(
                  (team) => team.id === row.id && team.revision === row.revision && team.cut === row.cut
                )
            )
          )
            throw new Error(cutConflict);
          mode = other ? 'join' : 'share';
        }
        if (
          publish &&
          (result.spreadsheetId !== project.teamSheetId ||
            (project.googleSheet && result.spreadsheetUnlinked))
        ) {
          await followSheet(result);
          throw new Error(
            'The repository spreadsheet changed. Check the Google Sheets section and try again.'
          );
        }
        const sharedId = result.spreadsheetId || (publish ? project.googleSheet?.spreadsheetId : undefined);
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
        if (mode === 'share' && !other) {
          // A tracker can predate the first GitHub sync for this assembly.
          // Bring its existing totals across before creating the team record.
          const sheet = automaticStart && sharedId ? await findSheet(sharedId) : undefined;
          if (sheet) {
            updated = applySheetSnapshot(withRepositorySheet(project, sharedId), sheet, true);
            if (
              project.parts.some(
                (part, i) => part.cut > (part.subassemblyCut ?? 0) && part.cut !== updated.parts[i].cut
              )
            )
              throw new Error(
                'Local cut counts differ from Google Sheets. Review the spreadsheet before syncing.'
              );
            if (updated.pendingPartUpdates?.length) {
              setProject((p) => (p.parts === project.parts && p.teamSheetId === sharedId ? updated : p));
              return;
            }
          } else if (!project.googleSheet && result.children?.length) {
            updated = withSubassemblyCuts(project, [...(localChildren ?? []), ...result.children]);
          }
          if (updated !== project) next = snapshot(updated);
        }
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
              const shared = validateProject(await api.githubPrepare(source, other!.commit, true));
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
            const previous = await loadShared(old);
            updated = reconcileGitProject(applyGitSnapshot(previous, source), project);
            updated = { ...updated, importedAt: project.importedAt, teamBase: other };
          } else updated = await loadShared(project);
          if (sharedId && !result.spreadsheetId) await api.productionSetSheet(source, null, sharedId);
        } else {
          if (base && other) {
            if (other.commit !== source.preparedCommit && base.commit !== other.commit)
              throw new Error('Shared CAD has changed. Check for updates before syncing.');
            next = merge(base, local!, other);
          }
          const changed = !other || !equal({ ...next, updatedAt: other.updatedAt }, other);
          next = changed ? { ...next, updatedAt: new Date().toISOString() } : other!;
          updated = receive(updated, next);
          if (changed || sendStep || result.needsReadme || (!result.spreadsheetId && sharedId)) {
            if (
              automaticStart &&
              (needsPreparation(latest.current) || !equal(snapshot(latest.current), local))
            )
              throw new Error('The local project changed during sync. Check your edits and try again.');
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
            await api.googleReport(sharedId, withMaterials(updated), 'ensure');
          } catch (e) {
            setReportIssue(e instanceof Error ? e.message : String(e));
          }
        }
        const withSheet = (p: Project) =>
          withRepositorySheet({ ...p, googleSheet: undefined, trackerUrl: undefined }, sharedId);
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
        if (!enabled && publish) {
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
  // Flush pending edits before the next assembly reads the same branch.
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
    if (!source || !signedIn || paused) return;
    const run = () => {
      if (waitingForEdit.current) return;
      if (!enabled || blocked || pending) void operate.current('check');
      else void operate.current(base ? 'sync' : 'start');
    };
    run();
    const timer = setInterval(run, Number(poll.value));
    window.addEventListener('online', run);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', run);
    };
  }, [enabled, signedIn, googleSignedIn, paused, blocked, pending, !!base, poll.value, revision, stepCheck]);
  // Start the timer on the first pending edit. Continued cutting should
  // not postpone a batch indefinitely. operate.current uses the latest edits.
  useEffect(() => {
    if (!signedIn || paused || busy || error || !enabled || !base || blocked || !dirty) return;
    waitingForEdit.current = true;
    const timer = setTimeout(() => {
      waitingForEdit.current = false;
      void operate.current('sync');
    }, Number(delay.value));
    return () => {
      waitingForEdit.current = false;
      clearTimeout(timer);
    };
  }, [delay.value, signedIn, paused, busy, error, enabled, dirty, blocked, !!base]);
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
  const issue = error || reportIssue || sheetIssue || (project.googleSheet && sheets.syncError);
  function githubStatus() {
    if (!signedIn) return 'Signed out';
    if (!enabled) return 'Off';
    if (error) return 'Sync issue';
    if (blocked) return 'Waiting for CAD';
    if (pending || dirty) return 'Pending';
    if (!active) return 'Connecting…';
    return shareStep && missingStep ? 'STEP pending' : 'In sync';
  }
  const status = githubStatus();
  const label = issue
    ? 'Team sync'
    : active && (!signedIn || blocked || dirty)
      ? !signedIn
        ? 'Sign in'
        : blocked
          ? 'Cuts on hold'
          : 'Pending'
      : 'Team sync';
  function open() {
    setShow(true);
    if (source && (!enabled || active || !remote)) void operate.current('check');
  }
  function submit() {
    if (!active && !remote) {
      void operate.current('check');
      return;
    }
    void operate.current(active ? 'sync' : joining ? 'join' : 'share', true);
  }
  function leave() {
    localStorage.setItem(pref, 'off');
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
        ref={trigger}
        className={'barbtn team-button' + (issue ? ' issue' : '')}
        aria-label={label === 'Team sync' ? 'Team sync' : 'Team sync · ' + label}
        title={issue || 'Manage team sync and Google Sheets'}
        onClick={open}
      >
        <Users size={15} />
        {label}
      </button>
      {show && (
        <dialog
          onClose={(event) => {
            if (event.target !== event.currentTarget) return;
            setShow(false);
            trigger.current?.focus();
          }}
          onCancel={(event) => {
            if (paused) event.preventDefault();
          }}
          className="modal team-dialog"
          ref={dialog}
          aria-label="Team sync"
        >
          <div className="team-heading">
            <div>
              <h2>Team sync</h2>
              <small>
                {source ? [source.repository, source.branch, source.assembly].join(' · ') : project.name}
              </small>
            </div>
            <button
              className="subtle"
              aria-label="Close Team sync"
              disabled={paused}
              onClick={() => dialog.current?.close()}
            >
              <X size={17} />
            </button>
          </div>
          {source && (
            <section className="sync-section github-section" aria-labelledby="team-github">
              <div className="sync-heading">
                <Github size={18} />
                <h3 id="team-github">GitHub</h3>
                <span className={'sync-badge' + (status === 'In sync' ? ' connected' : '')}>{status}</span>
              </div>
              {active && <p>Last shared update {new Date(base.updatedAt).toLocaleString()}</p>}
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
                  Include STEP files
                </label>
                {signedIn &&
                  !blocked &&
                  remote &&
                  (remote.stepShared ? (
                    <span>STEP files are available for this assembly.</span>
                  ) : remote.stepBytes ? (
                    <>
                      <span>Ready to share · {(remote.stepBytes / 1048576).toFixed(1)} MB</span>
                      {!active && (
                        <>
                          <button disabled={busy || paused} onClick={() => void operate.current('step')}>
                            Share STEP files only
                          </button>
                          <span>
                            Anyone with repository access can open the model. Cuts and Sheets stay unchanged.
                          </span>
                        </>
                      )}
                    </>
                  ) : rebuildWarning ? (
                    <span>Resolve the SolidWorks rebuild warnings before sharing STEP files.</span>
                  ) : (
                    <>
                      {shareStep &&
                        (!prepareStep ? (
                          <span>Waiting for a Windows teammate to share STEP files for this revision.</span>
                        ) : active ? (
                          <span>
                            {automaticStep.current === revision && !paused && !checkingCad
                              ? 'STEP files are still missing. Retry preparation in SolidWorks.'
                              : 'Preparing STEP files for this assembly…'}
                          </span>
                        ) : (
                          <span>
                            CutPilot will prepare missing STEP files in SolidWorks when you start syncing.
                          </span>
                        ))}
                      {prepareStep &&
                        (!shareStep ||
                          (active && automaticStep.current === revision && !paused && !checkingCad)) && (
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
              {blocked && (
                <p>
                  Waiting for complete CAD. Local cut edits stay on this device until preparation succeeds.
                </p>
              )}
              {pending && <p>Sync pending Google Sheets edits first.</p>}
              {project.googleSheet && !project.teamSheetId && !pending && (
                <p>Sharing cuts also shares the current spreadsheet link with this repository.</p>
              )}
              {error && (
                <p role="alert" className="github-error">
                  {error}
                </p>
              )}
              <div className="sync-actions">
                {enabled && (
                  <button disabled={busy} onClick={leave}>
                    Stop sync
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
                    disabled={busy || paused || blocked || pending}
                    onClick={submit}
                  >
                    {busy
                      ? 'Checking…'
                      : active
                        ? 'Sync now'
                        : !remote
                          ? 'Check GitHub'
                          : joining && error === cutConflict
                            ? 'Use team counts'
                            : shareStep
                              ? 'Sync cuts and STEP files'
                              : 'Sync cuts only'}
                  </button>
                )}
              </div>
            </section>
          )}
          <TeamSheets
            {...sheets}
            project={project}
            setProject={setProject}
            githubSignedIn={signedIn}
            githubBusy={busy}
            issue={sheetIssue || reportIssue}
          />
        </dialog>
      )}
    </>
  );
}
