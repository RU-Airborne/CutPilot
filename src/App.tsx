import { useEffect, useRef, useState } from 'react';
import { Copy, LoaderCircle } from 'lucide-react';
import TeamTracking from './components/TeamTracking';
import PartsPanel from './components/PartsPanel';
import InspectorSlot from './components/InspectorSlot';
import PartDetails from './components/PartDetails';
import ProgressBar from './components/ProgressBar';
import SplitWorkbench from './components/SplitWorkbench';
import CuttingFiles from './components/CuttingFiles';
import Viewer from './components/Viewer';
import { mergeBom, progress, updatePart, validateProject } from './model';
import { loadWorkspace, saveWorkspace } from './storage';
import type {
  GoogleStatus,
  GitHubStatus,
  GitSelection,
  Part,
  Project,
  SheetSnapshot,
  TaperMode,
  RecentProject,
} from './types';
import { applyTaperMode, savedTaperMode } from './taper';
import Settings from './components/Settings';
import Tracker from './components/Tracker';
import { setCutCount, applySheetSnapshot, queueTrackerChanges } from './sheets';
import { useSheetSync } from './useSheetSync';
import { savedTheme, useTheme } from './theme';
import { ThemeChoiceDialog } from './components/ThemeChoiceDialog';
import AssemblyCopies from './components/AssemblyCopies';
import { applySpareAmount, savedSpareAmount, splitMaterial } from './quantities';
import PreparationProgress from './components/PreparationProgress';
import type { PreparationStatus } from './types';
import GitHubDialog from './components/GitHubDialog';
import CutHistory from './components/CutHistory';
import { useProjectBranches } from './useProjectBranches';
import { useGitHubSync } from './useGitHubSync';
import {
  sourceIdentity,
  applyGitSnapshot,
  assemblyPending,
  needsPreparation,
  reconcileGitProject,
} from './github';
import { NavRail, pageLabels, type Page } from './components/shell/NavRail';
import { TopBar } from './components/shell/TopBar';
import { Notice } from './components/shell/Notice';
import { StartingUpSplash, Welcome } from './components/shell/Welcome';
import { materialSiblings, mergeMaterialGroups } from './materialGroups';
const fresh = (): Project => ({
  version: 1,
  name: 'Untitled',
  source: '',
  importedAt: new Date().toISOString(),
  parts: [],
  defaultSpare: savedSpareAmount(),
});
export default function App() {
  const [project, setProject] = useState<Project>(fresh),
    [loaded, setLoaded] = useState(false),
    [selected, setSelected] = useState('');
  const [preparation, setPreparation] = useState<PreparationStatus | null>(null);
  useEffect(() => window.cutpilot?.onPreparationProgress?.(setPreparation), []);
  const [taper, setTaper] = useState<TaperMode>(savedTaperMode);
  function changeTaper(mode: TaperMode) {
    localStorage.setItem('cutpilot-taper-mode', mode);
    setTaper(mode);
    setProject((p) => queueTrackerChanges(p, applyTaperMode(p, mode)));
    if (mode !== 'side' && project.parts.some((p) => p.profile?.method === 'side-view' && !p.profileOptions))
      setNotice(
        'Reimport the STEP assembly to choose a different profile for parts saved with an older version.'
      );
  }
  const [focusRequest, setFocusRequest] = useState(0);
  function choosePart(id: string) {
    setSelected(id);
    setFocusRequest((value) => value + 1);
  }
  const [copiesOpen, setCopiesOpen] = useState(false);
  function changeCopies(next: Project) {
    setProject(next);
    setCopiesOpen(false);
    if (next.googleSheet) setNotice('Use Upload part list in Google Sheets to publish the new quantities.');
  }
  function changeSpare(amount: number) {
    if (!Number.isInteger(amount) || amount < 0 || amount > 1000) return;
    localStorage.setItem('cutpilot-spare-amount', String(amount));
    setProject((p) => applySpareAmount(p, amount));
  }
  function split(ids: string[], material: string) {
    try {
      const id = crypto.randomUUID();
      setProject(splitMaterial(project, selected, ids, material, id));
      choosePart(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function merge(ids: string[], keepId: string) {
    try {
      const id = crypto.randomUUID();
      setProject(mergeMaterialGroups(project, ids, keepId, id));
      choosePart(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  const [busy, setBusy] = useState(''),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const [theme, setTheme, effectiveTheme, previewTheme] = useTheme();
  const [askTheme, setAskTheme] = useState(() => !savedTheme());
  const [skipWelcome, setSkipWelcome] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [tab, setTab] = useState<Page>('parts');
  const [recent, setRecent] = useState<RecentProject[]>([]);
  const [gitInitial, setGitInitial] = useState<GitSelection>();
  const [signInOnly, setSignInOnly] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [account, setAccount] = useState<GoogleStatus>({ configured: false, signedIn: false, email: '' });
  const [githubAccount, setGitHubAccount] = useState<GitHubStatus>({
    signedIn: false,
    login: '',
    canPrepare: false,
  });
  const [githubOpen, setGitHubOpen] = useState(false),
    [historyScope, setHistoryScope] = useState<{ partId?: string } | null>(null);
  const branches = useProjectBranches(project.gitSource, githubAccount.signedIn, effectiveTheme);
  const githubSync = useGitHubSync(project, setProject, loaded, githubAccount, !!busy || githubOpen);
  const [sheetDraft, setSheetDraft] = useState<{ identity: string; url: string }>();
  const sheetSync = useSheetSync(project, setProject, loaded);
  useEffect(() => {
    window.cutpilot
      ?.recentProjects()
      .then((rows) =>
        setRecent((current) => [...current, ...rows.filter((r) => !current.some((v) => v.id === r.id))])
      )
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    window.cutpilot
      ?.googleStatus()
      .then(setAccount)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    window.cutpilot
      ?.githubStatus()
      .then(setGitHubAccount)
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    (async () => {
      const p = (await window.cutpilot?.startupProject()) || (await loadWorkspace());
      if (p && !p.demo) {
        const next = validateProject(p),
          restored = applyTaperMode(window.cutpilot ? await prepareSaved(next) : next, savedTaperMode());
        if (window.cutpilot) await remember(restored);
        setProject(restored);
      }
      setLoaded(true);
    })()
      .catch((e) => setError(`Could not restore the last workspace: ${e.message}`))
      .finally(() => setRestoring(false));
  }, []);
  useEffect(() => {
    if (!loaded) return;
    let active = true;
    const timer = setTimeout(() => {
      saveWorkspace(project)
        .then(() => {
          if (active) setSaveError('');
        })
        .catch(() => {
          if (active) setSaveError('Auto-save failed. Save a project file to keep your changes.');
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [project, loaded]);
  const totals = progress(project.parts),
    part = project.parts.find((p) => p.id === selected);
  useEffect(() => {
    if (!selected || part) return;
    const successor = project.cutHistory?.find(
      (h) => h.partId === selected && h.successorId && project.parts.some((p) => p.id === h.successorId)
    );
    if (successor?.successorId) choosePart(successor.successorId);
  }, [selected, part, project.cutHistory, project.parts]);
  function patch(values: Partial<Part>) {
    setProject((p) =>
      (assemblyPending(p) || p.exportBlocked) && values.reviewed
        ? p
        : queueTrackerChanges(p, {
            ...p,
            parts: p.parts.map((v) => (v.id === selected ? updatePart(v, values) : v)),
          })
    );
  }
  function recordCut(target: Part, count: number) {
    setProject((p) => {
      const current = p.parts.find((v) => v.id === target.id && v.revision === target.revision);
      return current?.included
        ? setCutCount(
            p,
            current.id,
            count,
            undefined,
            undefined,
            (p.teamBase ? githubAccount.login : account.email || githubAccount.login) || undefined
          )
        : p;
    });
  }
  function resolveCuts(target: Part, reuse: boolean) {
    setProject((p) => {
      const current = p.parts.find((v) => v.id === target.id && v.revision === target.revision);
      if (!current?.previousCut || current.sourceStale || current.cut !== target.cut) return p;
      const resolved = {
        ...p,
        parts: p.parts.map((v) => (v === current ? { ...v, previousCut: undefined } : v)),
      };
      if (!reuse || current.cut) return resolved;
      // Both operators accepting the same batch must credit it only once.
      const eventId = 'reuse-' + current.id.slice(0, 48) + '-' + current.revision.slice(0, 64);
      return setCutCount(
        resolved,
        current.id,
        current.previousCut.cut,
        eventId,
        undefined,
        (p.teamBase ? githubAccount.login : account.email || githubAccount.login) || undefined
      );
    });
  }
  function saveComment(target: Part, notes: string) {
    setProject((p) =>
      queueTrackerChanges(p, {
        ...p,
        parts: p.parts.map((v) =>
          v.id === target.id && v.revision === target.revision && v.notes !== notes ? { ...v, notes } : v
        ),
      })
    );
  }
  async function action(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  }
  function bridge() {
    if (!window.cutpilot) throw new Error('Open the CutPilot desktop app to use this action.');
    return window.cutpilot;
  }
  async function prepareSaved(saved: Project) {
    try {
      return validateProject(await bridge().prepareProject(saved));
    } catch (error) {
      if (!saved.parts.length) throw error;
      const warning =
        'Using saved profiles. Could not update model orientation. ' +
        (error instanceof Error ? error.message : String(error));
      return { ...saved, sourceWarnings: [warning, ...(saved.sourceWarnings ?? [])].slice(0, 1000) };
    }
  }
  async function remember(value = project) {
    if (!value.parts.length && !value.gitSource) return null;
    const entry = await bridge().rememberProject(value);
    setRecent((rows) => [entry, ...rows.filter((r) => r.id !== entry.id)].slice(0, 20));
    return entry;
  }
  const beforeSwitch = useRef<() => Promise<Project | undefined>>(null);
  async function adopt(load: (previous: RecentProject | null) => Promise<Project | null>, imported = false) {
    const synced = await beforeSwitch.current?.();
    const previous = await remember(synced ?? project);
    try {
      const raw = await load(previous);
      if (!raw) return;
      const p = imported ? validateProject(raw) : await prepareSaved(validateProject(raw));
      const next = applyTaperMode(imported ? applySpareAmount(p, savedSpareAmount()) : p, savedTaperMode());
      await remember(next);
      setProject(next);
      setLoaded(true);
      setSelected('');
      setFocusRequest(0);
      setTab((page) => (page === 'tracker' && !imported ? 'tracker' : 'parts'));
    } catch (e) {
      if (previous) await bridge().openRecentProject(previous.id);
      throw e;
    }
  }
  async function replace(kind: 'import' | 'open') {
    await action(kind === 'import' ? 'Reading model and checking flat profiles…' : 'Opening project…', () =>
      adopt(() => (kind === 'import' ? bridge().importStep() : bridge().openProject()), kind === 'import')
    );
  }
  async function openRecent(entry: RecentProject) {
    await action('Opening project…', () => adopt(() => bridge().openRecentProject(entry.id)));
  }
  function showGitHub(initial?: GitSelection, accountOnly = false) {
    setSignInOnly(accountOnly);
    setGitInitial(initial);
    setGitHubOpen(true);
  }
  function recentFor(source: GitSelection, rows = recent) {
    const matches = rows.filter(
      (r) =>
        r.git &&
        r.git.repository.toLowerCase() === source.repository.toLowerCase() &&
        r.git.branch === source.branch &&
        r.git.assembly === source.assembly
    );
    return (
      matches.find((r) => r.git!.configuration === source.configuration) ||
      (!source.configuration && matches.length === 1 ? matches[0] : undefined)
    );
  }
  async function switchAssembly(selection: GitSelection) {
    const current = project.gitSource;
    if (
      !current ||
      current.branch !== selection.branch ||
      current.repository.toLowerCase() !== selection.repository.toLowerCase()
    )
      return;
    const cached = recentFor(selection);
    if (cached) {
      await openRecent(cached);
      return;
    }
    await action('Opening model…', () => openGitHub(selection));
  }
  async function switchBranch(branch: string) {
    const current = project.gitSource;
    if (!current || current.branch === branch) return;
    const source = { ...current, branch },
      cached = recentFor(source);
    if (cached) {
      await openRecent(cached);
      return;
    }
    await action(`Opening ${branch}…`, async () => {
      const files = await bridge().githubAssemblies(source.repository, branch);
      if (!files.includes(source.assembly)) {
        showGitHub(source);
        return;
      }
      await openGitHub(source);
    });
  }
  async function bom() {
    await action('Reading parts list…', async () => {
      const result = await bridge().importBom();
      if (!result) return;
      const merged = mergeBom(project, result.rows);
      setProject(queueTrackerChanges(project, merged.project));
      setNotice(
        `${merged.matched} part rows matched by name. ${[...result.warnings, ...merged.warnings].join(' ') || 'Unmatched parts were left unchanged.'}`
      );
    });
  }
  async function save(saveAs = true) {
    await action('Saving project…', async () => {
      const filename = await bridge().saveProject(project, saveAs);
      if (filename) {
        await remember();
        setNotice(`Project saved: ${filename}`);
      }
    });
  }
  async function exportFiles(ids?: string[]) {
    await action('Writing vector PDFs…', async () => {
      const result = await bridge().exportParts(project, ids);
      if (result)
        setNotice(
          `Exported ${result.files} ${result.files === 1 ? 'PDF' : 'PDFs'} to ${result.file || result.directory}.`
        );
    });
  }
  function sheetSnapshot(snapshot: SheetSnapshot, metadata = false) {
    setProject((p) => applySheetSnapshot(p, snapshot, metadata));
  }
  async function googleSignIn() {
    await action('Waiting for Google sign-in…', async () => setAccount(await bridge().googleSignIn()));
  }
  async function googleConfigure() {
    await action('Configuring Google sign-in…', async () => setAccount(await bridge().googleConfigure()));
  }
  async function googleSignOut() {
    await action('Signing out…', async () => setAccount(await bridge().googleSignOut()));
  }
  async function openGitHub(source: GitSelection) {
    await adopt(async (savedCurrent) => {
      const rows = savedCurrent ? [savedCurrent, ...recent.filter((r) => r.id !== savedCurrent.id)] : recent;
      const cached = recentFor(source, rows);
      let prepared: Project;
      try {
        if (cached) {
          const saved = validateProject(await bridge().openRecentProject(cached.id));
          const git = saved.gitSource;
          if (
            git &&
            git.repository.toLowerCase() === source.repository.toLowerCase() &&
            git.branch === source.branch &&
            git.assembly === source.assembly &&
            (!source.configuration || git.configuration === source.configuration) &&
            saved.parts.length &&
            saved.parts.every((p) => p.git) &&
            !saved.partialImport &&
            !saved.exportBlocked &&
            !needsPreparation(saved) &&
            (saved.displayMeshVersion ?? 0) >= 2
          ) {
            const latest = await bridge().githubCheck(source);
            if (
              latest.files[source.assembly] &&
              Object.keys(git.files).length === Object.keys(latest.files).length &&
              Object.keys(git.files).every((file) => git.files[file] === latest.files[file])
            )
              return applyGitSnapshot(saved, latest);
          }
        }
        prepared = validateProject(await bridge().githubPrepare(source));
      } catch (error) {
        if (!cached) throw error;
        const previous = validateProject(await bridge().openRecentProject(cached.id));
        const warning =
          'Opened the saved model. CAD refresh failed. ' +
          (error instanceof Error ? error.message : String(error));
        return {
          ...previous,
          gitSource: { ...previous.gitSource!, preparedCommit: '' },
          sourceWarnings: [warning, ...(previous.sourceWarnings ?? [])].slice(0, 1000),
        };
      }
      const entry = recentFor(prepared.gitSource || source, rows);
      if (!entry) return applySpareAmount(prepared, savedSpareAmount());
      const previous = validateProject(await bridge().openRecentProject(entry.id));
      return prepared.gitSource?.preparedCommit
        ? reconcileGitProject(applyGitSnapshot(previous, prepared.gitSource), prepared)
        : previous;
    });
    setGitHubOpen(false);
  }
  const requestBusy = useRef(false),
    requestHandler = useRef(() => {});
  requestHandler.current = () => {
    const api = window.cutpilot;
    if (
      askTheme ||
      !api?.nextLaunch ||
      !loaded ||
      busy ||
      githubOpen ||
      githubSync.preparing ||
      requestBusy.current
    )
      return;
    requestBusy.current = true;
    void api
      .nextLaunch()
      .then(async (source) => {
        if (!source) return;
        if (source === 'project') {
          await action('Opening project…', () => adopt(() => api.openProject(true)));
          return;
        }
        let signedIn = githubAccount.signedIn;
        if (!signedIn) {
          try {
            const account = await api.githubUseExistingSignIn();
            setGitHubAccount(account);
            signedIn = account.signedIn;
          } catch {
            /* Offer manual sign-in with the selection retained. */
          }
        }
        if (!signedIn) {
          showGitHub(source);
          return;
        }
        await action('Opening model from SolidLocker…', () => openGitHub(source));
      })
      .catch((e) => setError(e.message))
      .finally(() => {
        requestBusy.current = false;
      });
  };
  useEffect(() => window.cutpilot?.onLaunch?.(() => requestHandler.current()), []);
  useEffect(() => {
    requestHandler.current();
  }, [askTheme, loaded, busy, githubOpen, githubSync.preparing]);
  function autoUpdate(enabled: boolean) {
    setProject((p) => (p.gitSource ? { ...p, gitSource: { ...p.gitSource, autoUpdate: enabled } } : p));
  }
  const menuHandler = useRef<(action: string) => void>(() => {});
  menuHandler.current = (command) => {
    if (busy || askTheme || restoring) return;
    if (command === 'github') showGitHub();
    else if (command === 'import' || command === 'open') void replace(command);
    else if (command === 'save') void save(false);
    else if (command === 'save-as') void save(true);
    else if (command === 'bom') void bom();
    else if (command === 'export') setTab('export');
    else if (command === 'tracker') setTab('tracker');
    else if (command === 'settings') setTab('settings');
  };
  useEffect(() => window.cutpilot?.onMenuAction((command) => menuHandler.current(command)), []);
  useEffect(() => {
    window.cutpilot?.setProjectName(project.name);
  }, [project.name]);
  if (askTheme)
    return (
      <div className="app">
        <ThemeChoiceDialog
          initial={theme}
          onPreview={previewTheme}
          onDone={(value) => {
            setTheme(value);
            setAskTheme(false);
          }}
        />
      </div>
    );
  if (restoring)
    return (
      <div className="app">
        <StartingUpSplash />
      </div>
    );
  const hasProject = project.parts.length > 0 || !!project.gitSource;
  const showWelcome = !hasProject && tab === 'parts' && !skipWelcome;
  const tracking = tab === 'tracker';
  const waitingForCad = needsPreparation(project),
    blockExport = assemblyPending(project) || !!project.exportBlocked;
  const warnings = [githubSync.error, ...(project.sourceWarnings ?? [])].filter(Boolean);
  const modelName =
    (project.gitSource?.assembly || project.source)
      .split(/[\\/]/)
      .pop()
      ?.replace(/\.(sldasm|sldprt|step|stp)$/i, '') || project.name;
  const viewer = (
    <Viewer
      modelName={modelName}
      parts={project.parts}
      selected={selected}
      onSelect={choosePart}
      theme={effectiveTheme}
      focusRequest={focusRequest}
    >
      {waitingForCad && !project.parts.length ? (
        <>
          <strong>{githubSync.preparing ? 'Preparing model…' : 'Model needs CAD preparation'}</strong>
          <p>
            {githubSync.preparing
              ? 'The 3D view will update when preparation finishes.'
              : githubSync.error ||
                (githubAccount.canPrepare
                  ? 'Check for a shared STEP export or prepare this model in SolidWorks.'
                  : 'Check for shared STEP files or open a prepared .cutpilot project.')}
          </p>
          {!githubSync.preparing && (
            <div className="viewer-prompt-actions">
              <button
                disabled={!!busy || githubSync.checking}
                onClick={() =>
                  githubAccount.signedIn ? void githubSync.check() : showGitHub(undefined, true)
                }
              >
                {!githubAccount.signedIn
                  ? 'Sign in to prepare'
                  : githubAccount.canPrepare
                    ? 'Prepare model'
                    : 'Check for shared STEP'}
              </button>
              <button disabled={!!busy} onClick={() => void replace('open')}>
                Open prepared project…
              </button>
            </div>
          )}
        </>
      ) : null}
    </Viewer>
  );
  const tracker = tracking && (
    <Tracker
      key={sourceIdentity(project) || JSON.stringify([project.source, project.importedAt])}
      project={project}
      onChange={setProject}
      selected={selected}
      onSelect={choosePart}
      onReview={(id) => {
        choosePart(id);
        setTab('parts');
      }}
      onCut={recordCut}
      onComment={saveComment}
      run={action}
      onNotice={setNotice}
      account={account}
      githubSignedIn={githubAccount.signedIn}
      onAccount={setAccount}
      onSnapshot={sheetSnapshot}
      onSheetDraft={(url) => setSheetDraft({ identity: sourceIdentity(project), url })}
      {...sheetSync}
      onDisconnect={() =>
        setProject((p) => ({
          ...p,
          teamSheetId: p.googleSheet?.spreadsheetId || p.teamSheetId,
          googleSheet: undefined,
        }))
      }
    />
  );
  return (
    <div className="app" aria-busy={!!busy}>
      {!showWelcome && <NavRail page={tab} onGo={setTab} account={githubAccount} />}
      <div className="appmain" style={{ '--branch-color': branches.color } as React.CSSProperties}>
        {!showWelcome && (
          <TopBar
            branches={branches}
            project={project}
            account={githubAccount}
            recent={recent}
            busy={!!busy}
            checking={githubSync.checking}
            preparing={githubSync.preparing}
            error={githubSync.error}
            onCheck={() => void githubSync.check()}
            onAuto={autoUpdate}
            onBranch={(name) => void switchBranch(name)}
            onAssembly={(selection) => void switchAssembly(selection)}
            onHistory={() => setHistoryScope({})}
            onSave={() => void save(false)}
            onPick={(entry) => void openRecent(entry)}
            onForget={(id) => {
              void bridge()
                .forgetProject(id)
                .then(setRecent)
                .catch((e) => setError(e.message));
            }}
            onImport={() => void replace('import')}
            onOpen={() => void replace('open')}
            onGitHub={() => showGitHub()}
            onSignIn={() => showGitHub(undefined, true)}
            onSaveAs={() => void save(true)}
            onBom={() => void bom()}
            onShowFolder={() => void bridge().showProjectFolder()}
          >
            {loaded && project.gitSource && (
              <TeamTracking
                key={sourceIdentity(project)}
                beforeSwitch={beforeSwitch}
                prepareStep={githubAccount.canPrepare ? githubSync.prepareStep : undefined}
                draft={sheetDraft?.identity === sourceIdentity(project) ? sheetDraft.url : undefined}
                project={project}
                setProject={setProject}
                signedIn={githubAccount.signedIn}
                googleSignedIn={account.signedIn}
                paused={!!busy || githubOpen || githubSync.preparing || sheetSync.syncing}
                signIn={() => showGitHub(undefined, true)}
              />
            )}
          </TopBar>
        )}
        {preparation && !githubOpen && !busy && <PreparationProgress status={preparation} />}
        {(notice || error || saveError) && (
          <Notice
            message={error || saveError || notice}
            error={!!(error || saveError)}
            onDismiss={() => {
              setNotice('');
              setError('');
              setSaveError('');
            }}
          />
        )}
        {tab !== 'settings' &&
          hasProject &&
          (warnings.length > 0 || (waitingForCad && project.parts.length > 0)) && (
            <details className="cad-notes">
              <summary>
                {warnings.length ? `CAD warnings (${warnings.length})` : 'CAD update pending'} ·{' '}
                {project.exportBlocked
                  ? 'PDF export unavailable'
                  : project.partialImport
                    ? 'Some parts could not be loaded. Check quantities.'
                    : waitingForCad
                      ? 'Showing saved CAD. Cut counts are editable.'
                      : 'Check profiles and quantities before cutting.'}
              </summary>
              {warnings.map((message, index) => (
                <p key={index}>{message}</p>
              ))}
              {project.gitSource && githubAccount.signedIn && (
                <button disabled={!!busy || githubSync.checking} onClick={() => void githubSync.check()}>
                  Retry CAD update
                </button>
              )}
            </details>
          )}
        {tab !== 'settings' && (hasProject || tab !== 'parts') && (
          <div className="workspace-heading">
            <h2>{pageLabels[tab]}</h2>
            {hasProject && (!waitingForCad || project.parts.length > 0) && (
              <div className="production-summary">
                {!!project.parts.length && (
                  <button
                    className="copies-badge"
                    aria-haspopup="dialog"
                    title={
                      /\.sldprt$/i.test(project.gitSource?.assembly ?? project.source)
                        ? 'Edit part copies'
                        : 'Edit assembly copies'
                    }
                    disabled={!!busy || githubSync.preparing}
                    onClick={() => setCopiesOpen(true)}
                  >
                    <Copy size={13} />
                    {project.assemblyCopies ?? 1} {(project.assemblyCopies ?? 1) === 1 ? 'copy' : 'copies'}
                  </button>
                )}
                <span
                  className="summary-total"
                  title={`${totals.required} required${totals.spare ? `, ${totals.spare} spare` : ''}`}
                >
                  <b>{totals.total}</b> {totals.total === 1 ? 'piece' : 'pieces'}
                </span>
                <div className="summary-progress">
                  <ProgressBar parts={project.parts} legend />
                </div>
              </div>
            )}
          </div>
        )}
        <main className="workspace-stage">
          <div className="workspace-page" hidden={tab !== 'parts' && !tracking}>
            {hasProject ? (
              <SplitWorkbench viewer={viewer}>
                <div className="review-panels" hidden={tracking}>
                  <PartsPanel
                    onFiles={() => setTab('export')}
                    key={project.importedAt + project.source}
                    parts={project.parts}
                    selected={selected}
                    onSelect={choosePart}
                    waitingForCad={waitingForCad}
                  />
                  <InspectorSlot>
                    {part && (
                      <PartDetails
                        onResolve={(reuse) => resolveCuts(part, reuse)}
                        onClose={() => choosePart('')}
                        part={part}
                        onHistory={() => setHistoryScope({ partId: part.id })}
                        waitingForCad={waitingForCad}
                        siblings={materialSiblings(project, part)}
                        linked={!!project.googleSheet || !!project.teamBase}
                        onMerge={merge}
                        defaultSpare={project.defaultSpare ?? 0}
                        materials={project.parts.map((p) => p.material)}
                        onPatch={patch}
                        onTrack={() => setTab('tracker')}
                        onSplit={split}
                        onExport={() => exportFiles([part.id])}
                        busy={!!busy || blockExport}
                      />
                    )}
                  </InspectorSlot>
                </div>
                {tracker}
              </SplitWorkbench>
            ) : tracking ? (
              tracker
            ) : (
              <Welcome
                login={githubAccount.signedIn ? githubAccount.login : undefined}
                onSkip={showWelcome ? () => setSkipWelcome(true) : undefined}
                onImport={() => void replace('import')}
                onOpen={() => void replace('open')}
                onGitHub={() => showGitHub()}
              />
            )}
          </div>
          {(tab === 'export' || tab === 'settings') && (
            <div className={'workspace-page' + (tab === 'settings' ? ' settings-page' : '')} key={tab}>
              {tab === 'export' && (
                <CuttingFiles
                  parts={project.parts}
                  waitingForCad={waitingForCad}
                  busy={!!busy || blockExport}
                  onExport={(ids) => void exportFiles(ids)}
                  onSelect={(id) => {
                    choosePart(id);
                    setTab('parts');
                  }}
                />
              )}
              {tab === 'settings' && (
                <Settings
                  onPreview={previewTheme}
                  theme={theme}
                  onTheme={setTheme}
                  taper={taper}
                  onTaper={changeTaper}
                  spare={project.defaultSpare ?? 0}
                  onSpare={changeSpare}
                  account={account}
                  onGoogleConfigure={googleConfigure}
                  onGoogleSignIn={googleSignIn}
                  onGoogleSignOut={googleSignOut}
                  onGoogleHelp={(url) => void action('Opening Google setup…', () => bridge().openLink(url))}
                  github={githubAccount}
                  project={project}
                  onGitHubSignIn={() => showGitHub(undefined, true)}
                  onGitHubSignOut={() =>
                    void action('Signing out…', async () => setGitHubAccount(await bridge().githubSignOut()))
                  }
                  onAuto={autoUpdate}
                />
              )}
            </div>
          )}
        </main>
      </div>
      {copiesOpen && (
        <AssemblyCopies project={project} onApply={changeCopies} onClose={() => setCopiesOpen(false)} />
      )}
      {githubOpen && (
        <GitHubDialog
          preparation={preparation}
          account={githubAccount}
          onAccount={setGitHubAccount}
          onClose={() => setGitHubOpen(false)}
          onOpen={openGitHub}
          initial={gitInitial}
          signInOnly={signInOnly}
        />
      )}
      {historyScope && (
        <CutHistory
          key={JSON.stringify([project.source, project.importedAt, historyScope.partId])}
          project={project}
          partId={historyScope.partId}
          signedIn={githubAccount.signedIn}
          onSignIn={() => {
            setHistoryScope(null);
            showGitHub(undefined, true);
          }}
          onClose={() => setHistoryScope(null)}
        />
      )}
      {busy && (
        <div className="busy-overlay" role="status">
          <div>
            <LoaderCircle size={24} className="spin" />
            <b>{busy}</b>
            {preparation && !githubOpen && <PreparationProgress status={preparation} />}
            {busy === 'Waiting for Google sign-in…' && (
              <button onClick={() => bridge().googleCancelSignIn()}>Cancel sign-in</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
