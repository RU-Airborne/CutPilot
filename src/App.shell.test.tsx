// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import { UnitsProvider } from './units';
import demo from './demo.json';
import type { Bridge, Project, RecentProject } from './types';

const storage = vi.hoisted(() => ({
  loadWorkspace: vi.fn(),
  saveWorkspace: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('./storage', () => storage);
vi.mock('./components/Viewer', () => ({
  default: ({
    modelName,
    defaultMode,
    navigationRef,
    hideExcluded,
    onHideExcludedChange,
    selected,
    parts,
    children,
  }: {
    modelName: string;
    defaultMode?: string;
    navigationRef?: React.Ref<HTMLDivElement>;
    hideExcluded: boolean;
    onHideExcludedChange: (hidden: boolean) => void;
    selected: string;
    parts: Project['parts'];
    children?: ReactNode;
  }) => (
    <div
      data-testid="viewer"
      data-mode={defaultMode}
      data-model={modelName}
      data-selected={selected}
      data-parts={parts.length}
    >
      <div ref={navigationRef} className="viewer-navigation" />
      <button
        aria-label="Hide excluded"
        aria-pressed={hideExcluded}
        onClick={() => onHideExcludedChange(!hideExcluded)}
      />
      {parts.length === 0 && children}
    </div>
  ),
}));
vi.mock('./components/SplitWorkbench', () => ({
  default: ({ viewer, children }: { viewer: ReactNode; children: ReactNode }) => (
    <div>
      {viewer}
      {children}
    </div>
  ),
}));
const githubCheck = vi.hoisted(() => vi.fn());
vi.mock('./useGitHubSync', () => ({
  useGitHubSync: () => ({ checking: false, preparing: false, error: '', check: githubCheck }),
}));
vi.mock('./useSheetSync', () => ({
  useSheetSync: () => ({ sync: vi.fn(), flush: vi.fn(), syncing: false, syncError: '', lastSync: '' }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement, root: Root, api: Bridge, entries: Map<string, Project>;
function project(branch?: string): Project {
  const p = structuredClone(demo) as Project;
  p.demo = false;
  p.name = 'Test plane';
  p.parts = p.parts.slice(0, 2);
  p.displayMeshVersion = 2;
  p.parts[0] = {
    ...p.parts[0],
    quantity: 3,
    cut: 1,
    material: 'Balsa',
    spare: 1,
    notes: 'Keep this allocation',
  };
  if (branch)
    p.gitSource = {
      repository: 'team/plane',
      branch,
      assembly: 'Plane.SLDASM',
      configuration: 'Default',
      commit: 'a'.repeat(40),
      preparedCommit: 'a'.repeat(40),
      files: { 'Plane.SLDASM': 'a'.repeat(40) },
      assemblyFiles: ['Plane.SLDASM'],
      checkedAt: new Date().toISOString(),
      autoUpdate: false,
    };
  return p;
}
const id = (p: Project) => p.gitSource?.branch || p.source;
const record = (p: Project): RecentProject => ({
  id: id(p),
  name: p.name,
  source: p.source,
  importedAt: p.importedAt,
  openedAt: new Date().toISOString(),
  filePath: `/${id(p)}.cutpilot`,
  git: p.gitSource,
});
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  localStorage.setItem('cutpilot-theme', 'system');
  entries = new Map();
  storage.loadWorkspace.mockResolvedValue(undefined);
  storage.saveWorkspace.mockResolvedValue(undefined);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
  HTMLElement.prototype.scrollIntoView = () => {};
  api = {
    startupProject: vi.fn().mockResolvedValue(null),
    prepareProject: vi.fn(async (p) => p),
    recentProjects: vi.fn(async () => [...entries.values()].map(record)),
    rememberProject: vi.fn(async (p) => {
      entries.set(id(p), structuredClone(p));
      return record(p);
    }),
    openRecentProject: vi.fn(async (key) => structuredClone(entries.get(key)!)),
    forgetProject: vi.fn(async () => []),
    setTheme: vi.fn(),
    setProjectName: vi.fn(),
    onMenuAction: vi.fn(() => () => {}),
    googleStatus: vi.fn(async () => ({ configured: false, signedIn: false, email: '' })),
    googlePrepareTeam: vi.fn(async () => false),
    productionSetSheet: vi.fn(async () => {}),
    githubStatus: vi.fn(async () => ({ signedIn: false, login: '', canPrepare: true })),
    githubBranches: vi.fn(async () => ['main', 'Prototype-1']),
    githubCancelSignIn: vi.fn(),
    saveProject: vi.fn(async () => '/saved.cutpilot'),
    openProject: vi.fn(),
    importStep: vi.fn(),
    exportParts: vi.fn(async () => ({ files: 1, directory: '/exports', parts: 1, partIds: [] })),
  } as unknown as Bridge;
  window.cutpilot = api;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.cutpilot;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render(p?: Project) {
  if (p) vi.mocked(api.startupProject).mockResolvedValue(p);
  await act(async () =>
    root.render(
      <UnitsProvider>
        <App />
      </UnitsProvider>
    )
  );
}
async function click(selector: string) {
  const target = document.querySelector<HTMLButtonElement>(selector);
  expect(target, selector).not.toBeNull();
  await act(async () => target!.click());
}
async function named(name: string, scope: ParentNode = document) {
  const button = [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
  expect(button, name).toBeDefined();
  await act(async () => button!.click());
}

it('asks for appearance before showing sign-in or the project menu and allows local import', async () => {
  localStorage.removeItem('cutpilot-theme');
  vi.mocked(api.importStep).mockResolvedValue(project());
  await render();
  expect(host.querySelector('.themepick')).not.toBeNull();
  expect(host.querySelector('.navrail,.ghbar,.welcome')).toBeNull();
  await named('Dark');
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(localStorage.getItem('cutpilot-theme')).toBeNull();
  await named('Use this appearance');
  expect(localStorage.getItem('cutpilot-theme')).toBe('dark');
  expect(host.querySelector('.navrail,.ghbar')).toBeNull();
  await named('Continue with GitHub');
  expect(host.querySelector('.github-signin')).not.toBeNull();
  await named('Back');
  await named('Import STEP');
  expect(api.importStep).toHaveBeenCalledOnce();
  expect(host.querySelector('.navrail')).not.toBeNull();
});

it('previews first-run screens without writing theme, authenticating or replacing the project', async () => {
  api.githubSignIn = vi.fn();
  await render(project());
  await click('[data-page="settings"]');
  const viewer = host.querySelector('[data-testid="viewer"]');
  await click('.devsection summary');
  await named('Appearance', host.querySelector('.splashrow')!);
  const preview = document.querySelector('.splashstage')!;
  await named('Dark', preview);
  await named('Use this appearance', preview);
  expect(document.documentElement.dataset.theme).toBe('dark');
  await named('Continue with GitHub', preview);
  await named('Sign in with GitHub', preview);
  expect(api.githubSignIn).not.toHaveBeenCalled();
  await named('Close preview', preview);
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(localStorage.getItem('cutpilot-theme')).toBe('system');
  expect(host.querySelector('[data-testid="viewer"]')).toBe(viewer);
  await named('Starting up', host.querySelector('.splashrow')!);
  expect(document.querySelector('.splashstage .launchscreen')).not.toBeNull();
  await act(async () => {
    document.querySelector('.splashstage')!.dispatchEvent(new Event('cancel'));
  });
  expect(document.querySelector('.splashstage')).toBeNull();
});

it('links the author, project and newer release from Settings on demand', async () => {
  const url = 'https://github.com/RU-Airborne/CutPilot/releases/tag/v0.4.0';
  api.openLink = vi.fn().mockResolvedValue(undefined);
  api.checkForUpdate = vi
    .fn()
    .mockResolvedValueOnce({ current: '0.3.7', latest: '0.4.0', newer: true, url })
    .mockResolvedValueOnce({ current: '0.4.0', latest: '0.4.0', newer: false, url })
    .mockRejectedValueOnce(new Error('Could not reach GitHub.'));
  await render(project());
  await click('[data-page="settings"]');
  expect(api.checkForUpdate).not.toHaveBeenCalled();
  expect(host.querySelector('.settingsby')?.textContent).toBe('by Scaven X at RU Airborne');
  await click('.settingsby a');
  await named('Open project on GitHub');
  expect(api.openLink).toHaveBeenCalledWith('https://github.com/scavenx');
  expect(api.openLink).toHaveBeenCalledWith('https://github.com/RU-Airborne/CutPilot');
  await named('Check for updates');
  expect(host.querySelector('.updatetool')?.textContent).toContain('v0.4.0 is available');
  await named('Open the release page');
  expect(api.openLink).toHaveBeenLastCalledWith(url);
  await named('Check for updates');
  expect(host.querySelector('.updatetool')?.textContent).toContain('up to date');
  expect(host.querySelector('.updatetool .notice-ok')).toBeNull();
  await named('Check for updates');
  expect(host.querySelector('.updatetool')?.textContent).toContain('Could not reach GitHub.');
});

it('starts without a GitHub gate and imports STEP through the project menu', async () => {
  vi.mocked(api.importStep).mockResolvedValue(project());
  await render();
  await named('Skip for now');
  expect(host.querySelector('.railwho-name')?.textContent).toBe('Not signed in');
  await click('.railaccount');
  expect(host.querySelector('.github-dialog')).toBeNull();
  expect(host.querySelector('.syncchip')).toBeNull();
  expect(host.querySelector('.welcome')?.textContent).toContain('Import STEP');
  await click('[aria-label="Project menu"]');
  await named('Import STEP…', document.querySelector('.repopop')!);
  expect(api.importStep).toHaveBeenCalledOnce();
  expect(host.querySelector('.list-footer')?.textContent).toContain('View cutting files');
  expect(host.querySelector('[data-testid="viewer"]')).not.toBeNull();
  expect(host.querySelector('.ghbar')?.textContent).not.toContain('Export');
});

it('pins the sidebar, keeps the viewer mounted across pages, and retains settings and export actions', async () => {
  const avatar = 'data:image/png;base64,cGhvdG8=';
  vi.mocked(api.githubStatus).mockResolvedValue({
    signedIn: true,
    login: 'pilot',
    name: 'Alex Pilot',
    avatar,
    canPrepare: true,
  });
  await render(project());
  const viewer = host.querySelector('[data-testid="viewer"]');
  expect(viewer?.getAttribute('data-mode')).toBe('materials');
  const rail = host.querySelector('.navrail')!;
  expect([...rail.querySelectorAll('[data-page]')].map((button) => button.textContent)).toEqual([
    'Part review',
    'Cut tracker',
    'PDF export',
    'Settings',
  ]);
  expect(host.querySelector('footer.statusbar')).toBeNull();
  expect(host.querySelector('.railwho-name')?.textContent).toBe('Alex Pilot');
  expect(host.querySelector('.railwho-handle')?.textContent).toBe('@pilot');
  expect(host.querySelector('.railface img')?.getAttribute('src')).toBe(avatar);
  expect(rail.querySelector('.railface')?.closest('button, a, [role="button"], [tabindex]')).toBeNull();
  await click('.railface img');
  expect(rail.querySelector('[aria-current="page"]')?.textContent).toBe('Part review');
  await click('[aria-label="Pin sidebar open"]');
  expect(localStorage.getItem('cutpilot-rail-pinned')).toBe('true');
  await named('Settings', host.querySelector('.navrail')!);
  expect(host.querySelector('section.settingspage')).not.toBeNull();
  expect(host.querySelector('dialog')).toBeNull();
  expect(host.querySelector('.accountname')?.textContent).toBe('Alex Pilot');
  expect(host.querySelector('.accountavatar img')?.getAttribute('src')).toBe(avatar);
  expect(host.querySelector('.settingshead .backbtn')).toBeNull();
  expect(host.querySelector('.workspace-page')?.hasAttribute('hidden')).toBe(true);
  expect(host.querySelector('[data-testid="viewer"]')).toBe(viewer);
  for (const label of ['Display units', 'Tapered part profile', 'App appearance'])
    expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
  expect(host.querySelector('[aria-label="Spare amount"]')).not.toBeNull();
  await named('PDF export', rail);
  expect(host.querySelector('.workspace-heading h2')?.textContent).toBe('PDF export');
  await named('Export all reviewed parts');
  expect(api.exportParts).toHaveBeenCalledOnce();
  expect(host.querySelector('.notice')?.textContent).toContain('Exported 1 PDF');
  await named('Cut tracker', rail);
  expect(viewer?.getAttribute('data-mode')).toBe('progress');
  expect(host.querySelector('.workspace-heading h2')?.textContent).toBe('Cut tracker');
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Export XLSX')).toBe(false);
  api.exportTracker = vi.fn(async () => '/tracker.xlsx');
  await act(async () => vi.mocked(api.onMenuAction).mock.calls[0][0]('export-tracker'));
  expect(api.exportTracker).toHaveBeenCalledOnce();
  await named('Part review', rail);
  expect(viewer?.getAttribute('data-mode')).toBe('materials');
  expect(host.querySelector('[data-testid="viewer"]')).toBe(viewer);
  expect(host.querySelector('.workspace-page')?.hasAttribute('hidden')).toBe(false);
});

it('still reports an auto-save failure after removing the status footer', async () => {
  vi.useFakeTimers();
  storage.saveWorkspace.mockRejectedValueOnce(new Error('Disk full'));
  await render(project());
  await act(async () => vi.advanceTimersByTimeAsync(400));
  expect(host.querySelector('.notice.warn')?.textContent).toContain(
    'Auto-save failed. Save a project file to keep your changes.'
  );
  await named('Settings', host.querySelector('.navrail')!);
  expect(host.querySelector('.notice.warn')?.textContent).toContain('Auto-save failed.');
});

it('keeps the GitHub viewer in Cut tracker on Mac before and after opening prepared geometry', async () => {
  const prepared = project('Prototype-1');
  const linked = { ...prepared, parts: [], gitSource: { ...prepared.gitSource!, preparedCommit: '' } };
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: false });
  vi.mocked(api.openProject).mockResolvedValueOnce(null).mockResolvedValueOnce(prepared);
  await render(linked);
  const viewer = host.querySelector('[data-testid="viewer"]')!;
  await named('Cut tracker', host.querySelector('.navrail')!);
  expect(host.querySelector('[data-testid="viewer"]')).toBe(viewer);
  expect(viewer.getAttribute('data-model')).toBe('Plane');
  await named('Check for shared STEP', viewer);
  expect(githubCheck).toHaveBeenCalledOnce();
  expect(host.querySelector('.ghbar .team-button')).not.toBeNull();
  expect(host.querySelector('.queue-empty')?.textContent).toBe('Waiting for the prepared part list');
  expect(host.querySelector('.production-summary')).toBeNull();
  await named('Open prepared project…', viewer);
  expect(viewer.getAttribute('data-parts')).toBe('0');
  await named('Open prepared project…', viewer);
  expect(host.querySelector('.workspace-heading h2')?.textContent).toBe('Cut tracker');
  expect(host.querySelector('[data-testid="viewer"]')).toBe(viewer);
  expect(viewer.getAttribute('data-parts')).toBe(String(prepared.parts.length));
  expect(host.querySelector('.production-summary')).not.toBeNull();
  await click('.tracker-queue .part-data-row .stock-detail');
  expect(viewer.getAttribute('data-selected')).toBe(prepared.parts[0].id);
  expect(host.querySelector('.tracker-entry h3')?.textContent).toBe(prepared.parts[0].name);
});

it('offers Windows preparation and keeps cached parts visible while newer GitHub CAD is pending', async () => {
  const cached = project('Prototype-1');
  cached.gitSource!.preparedCommit = 'b'.repeat(40);
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  await render({ ...cached, parts: [] });
  await named('Cut tracker', host.querySelector('.navrail')!);
  await named('Prepare model');
  expect(githubCheck).toHaveBeenCalledOnce();
  vi.mocked(api.openProject).mockResolvedValue(cached);
  await named('Open prepared project…');
  expect(host.querySelector('[data-testid="viewer"]')?.getAttribute('data-parts')).toBe(
    String(cached.parts.length)
  );
  expect(host.querySelector('.tracker-queue .part-data-row')).not.toBeNull();
  expect(host.querySelector('.queue-tabs button:disabled')).toBeNull();
});

it('opens saved CAD with a warning and records corrections while preparation is unavailable', async () => {
  const cached = project('main');
  cached.gitSource!.preparedCommit = '';
  Object.assign(cached.parts[0], { sourceStale: true, reviewed: false });
  vi.mocked(api.prepareProject).mockRejectedValueOnce(new Error('Broken reference'));
  await render(cached);
  expect(host.querySelector('.cad-notes')?.textContent).toContain('Broken reference');
  await named('Cut tracker', host.querySelector('.navrail')!);
  await click('.tracker-queue .part-data-row .tracker-cell-button');
  await click('[aria-label="Increase cut quantity"]');
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall?.[0].parts[0]).toMatchObject({ cut: 2, reviewed: false });
});

it('switches cached branches without losing material allocations, cut counts, or cut history', async () => {
  const initial = project('Prototype-1'),
    main = project('main');
  main.parts[0].cut = 3;
  main.parts[0].material = 'Plywood';
  initial.cutHistory = [
    {
      id: 'history',
      partId: initial.parts[0].id,
      name: 'Rib',
      revision: 'older',
      cut: 2,
      required: 3,
      spare: 0,
      material: 'Balsa',
      at: '2026-12-01',
      reason: 'updated',
    },
  ];
  entries.set('main', main);
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  await render(initial);
  expect(host.querySelector('.syncchip')).not.toBeNull();
  await click('[aria-label="Current branch"]');
  expect(document.querySelector('[role="listbox"]')?.textContent).not.toMatch(/create/i);
  await named('main', document.querySelector('[role="listbox"]')!);
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall?.[0].parts[0]).toMatchObject({
    cut: 3,
    material: 'Plywood',
    spare: 1,
  });
  await click('[aria-label="Current branch"]');
  await named('Prototype-1', document.querySelector('[role="listbox"]')!);
  await named('Save', host.querySelector('.ghbar')!);
  const restored = vi.mocked(api.saveProject).mock.lastCall![0];
  expect(restored.parts[0]).toMatchObject({
    cut: 1,
    material: 'Balsa',
    spare: 1,
    notes: 'Keep this allocation',
  });
  expect(restored.cutHistory).toEqual(initial.cutHistory);
});

it('selects another assembly in the current branch and restores the saved tracker on return', async () => {
  const plane = project('Prototype-1'),
    s = plane.gitSource!,
    assembly = 'Wings/Wing.SLDASM';
  s.files[assembly] = 'b'.repeat(40);
  s.files['Tail/Wing.SLDASM'] = 'c'.repeat(40);
  s.files['Rib.SLDPRT'] = 'd'.repeat(40);
  const wing = structuredClone(plane);
  wing.gitSource!.assembly = assembly;
  wing.name = 'Wing';
  wing.parts[0].cut = 2;
  const saved = new Map<string, Project>();
  api.rememberProject = vi.fn(async (p) => {
    const id = p.gitSource!.assembly;
    saved.set(id, structuredClone(p));
    return { ...record(p), id };
  });
  api.openRecentProject = vi.fn(async (id) => structuredClone(saved.get(id)!));
  api.githubPrepare = vi.fn(async () => wing);
  api.githubStatus = vi.fn(async () => ({ signedIn: true, login: 'pilot', canPrepare: true }));
  await render(plane);
  await click('[data-page="tracker"]');
  await click('[aria-label="Current assembly"]');
  const menu = document.querySelector('#model-list[role="tree"]')!;
  expect(menu.querySelectorAll('[role="treeitem"]')).toHaveLength(3);
  expect(menu.textContent).not.toContain('Rib');
  expect(menu.querySelector('[title="Wings/Wing.SLDASM"]')).toBeNull();
  await named('Wings', menu);
  expect(menu.querySelector('[title="Wings"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(menu.querySelector('[title="Wings/Wing.SLDASM"]')?.getAttribute('aria-level')).toBe('2');
  expect(api.githubPrepare).not.toHaveBeenCalled();
  await named('Wing', menu);
  expect(api.githubPrepare).toHaveBeenCalledWith({ repository: s.repository, branch: s.branch, assembly });
  expect(host.querySelector('[data-page="tracker"]')?.getAttribute('aria-current')).toBe('page');
  expect(host.querySelector('.assemblyselect')?.textContent).toContain('Wing');
  await click('[aria-label="Current assembly"]');
  expect(
    document.querySelector('#model-list [title="Wings/Wing.SLDASM"]')?.getAttribute('aria-selected')
  ).toBe('true');
  await named('Plane', document.querySelector('#model-list')!);
  expect(api.openRecentProject).toHaveBeenCalledWith(s.assembly);
  expect(api.githubPrepare).toHaveBeenCalledOnce();
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall![0].parts[0].cut).toBe(1);
  expect(saved.get(assembly)?.parts[0].cut).toBe(2);
});

it('opens a standalone part by path, keeps its tracker separate, and can return without preparing twice', async () => {
  const plane = preparedProject(),
    s = plane.gitSource!,
    path = 'Tail/Rib.SlDPrT';
  s.files[path] = 'a'.repeat(40);
  s.files['Tail/Rib.SLDDRW'] = 'b'.repeat(40);
  const rib = structuredClone(plane);
  rib.name = 'Rib';
  rib.source = path;
  rib.gitSource = { ...s, assembly: path, assemblyFiles: [path] };
  rib.parts[0].git = { ...rib.parts[0].git!, path, key: path + '\nDefault', files: [path] };
  rib.parts[0].cut = 0;
  rib.parts[0].quantity = 1;
  const saved = new Map<string, Project>();
  api.rememberProject = vi.fn(async (p) => {
    const id = p.gitSource!.assembly;
    saved.set(id, structuredClone(p));
    return { ...record(p), id };
  });
  api.openRecentProject = vi.fn(async (id) => structuredClone(saved.get(id)!));
  api.githubPrepare = vi.fn(async () => rib);
  api.githubStatus = vi.fn(async () => ({ signedIn: true, login: 'pilot', canPrepare: true }));
  await render(plane);
  await click('[data-page="tracker"]');
  await click('[aria-label="Current assembly"]');
  await click('.model-kinds button:last-child');
  expect(document.querySelectorAll('#model-list [role="treeitem"]')).toHaveLength(2);
  expect(document.querySelector('#model-list [title="Tail"]')?.getAttribute('aria-expanded')).toBe('false');
  const input = document.querySelector<HTMLInputElement>(
    '.assembly-options [aria-label="Search part files"]'
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'rib tail');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.querySelector('#model-list [title="Tail"]')?.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelectorAll('#model-list [aria-selected]')).toHaveLength(1);
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(api.githubPrepare).toHaveBeenCalledWith({
    repository: s.repository,
    branch: s.branch,
    assembly: path,
  });
  expect(host.querySelector('[aria-label="Current part"]')?.textContent).toContain('Rib');
  expect(host.querySelector('[data-page="tracker"]')?.getAttribute('aria-current')).toBe('page');
  await click('.copies-badge');
  expect(host.querySelector('#copies-title')?.textContent).toBe('Part copies');
  await named('Cancel', host.querySelector('.copies-dialog')!);
  await click('[aria-label="Current part"]');
  await click('.model-kinds button:first-child');
  await named('Plane', document.querySelector('#model-list')!);
  expect(saved.get(path)?.parts[0].cut).toBe(0);
  expect(saved.get(s.assembly)?.parts[0].cut).toBe(1);
  await click('[aria-label="Current assembly"]');
  await click('.model-kinds button:last-child');
  expect(document.querySelector('#model-list [title="Tail"]')?.getAttribute('aria-expanded')).toBe('true');
  await click('#model-list [title="Tail/Rib.SlDPrT"]');
  expect(api.openRecentProject).toHaveBeenLastCalledWith(path);
  expect(api.githubPrepare).toHaveBeenCalledOnce();
});

it('keeps the current project and restores its save destination when opening fails', async () => {
  const initial = project();
  await render(initial);
  vi.mocked(api.openProject).mockResolvedValue({ version: 99 } as unknown as Project);
  await click('[aria-label="Project menu"]');
  await named('Open another project…', document.querySelector('.repopop')!);
  expect(host.querySelector('.notice.warn')).not.toBeNull();
  expect(api.openRecentProject).toHaveBeenLastCalledWith(id(initial));
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall?.[0].parts[0]).toMatchObject({ cut: 1, material: 'Balsa' });
});

it('reopening the current GitHub assembly preserves progress from the restored workspace', async () => {
  const initial = project('Prototype-1');
  initial.parts = initial.parts.slice(0, 1);
  const part = initial.parts[0];
  part.spareOverride = true;
  part.git = {
    key: 'rib\nDefault',
    path: 'Rib.SLDPRT',
    configuration: 'Default',
    files: ['Rib.SLDPRT'],
    fingerprint: 'b'.repeat(64),
    geometry: 'c'.repeat(64),
  };
  part.instances = [{ id: 'rib-1', assemblyPath: 'Plane/rib-1', mesh: part.mesh }];
  initial.gitSource!.files['Rib.SLDPRT'] = 'd'.repeat(40);
  const prepared = structuredClone(initial);
  prepared.parts[0] = { ...prepared.parts[0], cut: 0, notes: '', material: '', spare: 0, reviewed: false };
  api.githubPrepare = vi.fn(async () => prepared);
  api.githubRepositories = vi.fn(async () => [{ name: 'team/plane', branch: 'Prototype-1' }]);
  api.githubAssemblies = vi.fn(async () => ['Plane.SLDASM']);
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  await render(initial);
  await click('[aria-label="Project menu"]');
  await named('Choose another repository from GitHub…', document.querySelector('.repopop')!);
  await click('.repopickitem');
  await click('[title="Plane.SLDASM"]');
  await named('Open assembly');
  expect(api.openRecentProject).toHaveBeenCalledWith('Prototype-1');
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall?.[0].parts[0]).toMatchObject({
    cut: 1,
    material: 'Balsa',
    spare: 1,
    notes: 'Keep this allocation',
    reviewed: true,
  });
});

it('stays on review until the operator opens the tracker, sharing its model selection with cut logging', async () => {
  const initial = project();
  initial.parts[0].reviewed = false;
  initial.parts[0].spareOverride = true;
  initial.parts[0].pdfUrl = 'https://example.com/drawing.pdf';
  await render(initial);
  await click('.part-row');
  expect(host.querySelector('.inspector [aria-label="Pieces cut"]')).toBeNull();
  expect(
    host.querySelector('.inspector input[type="url"],[aria-label="Use default spare amount"]')
  ).toBeNull();
  const viewer = host.querySelector('[data-testid="viewer"]')!;
  await click('[aria-label="Increase required quantity"]');
  await click('[aria-label="Decrease spare quantity"]');
  const required = host.querySelector<HTMLInputElement>('[aria-label="Required quantity"]')!;
  expect(required.value).toBe('4');
  act(() => {
    required.focus();
    required.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
  });
  expect(required.value).toBe('4');
  expect(document.activeElement).toBe(required);
  await named('Mark ready to cut');
  expect(host.querySelector('.workspace-heading h2')?.textContent).toBe('Part review');
  expect(host.querySelector('.ready-button')?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('.tracker-entry')).toBeNull();
  await named('Cuts & comments');
  expect(host.querySelector('.tracker-entry h3')?.textContent).toBe(initial.parts[0].name);
  const dot = host.querySelector<HTMLElement>('.tracker-entry .material-dot')!;
  expect(dot.style.background).toBe('var(--material-1)');
  expect(dot.style.background).toBe(
    host.querySelector<HTMLElement>('.tracker-queue .part-data-row.selected .material-dot')!.style.background
  );
  expect(host.querySelector('[data-testid="viewer"]')).toBe(viewer);
  expect(viewer.closest('[hidden]')).toBeNull();
  expect(host.querySelector('[title="Open linked cutting PDF"]')).toBeNull();
  await click('[aria-label="Increase cut quantity"]');
  const note = host.querySelector<HTMLTextAreaElement>('#tracker-comment')!;
  await act(async () => {
    note.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      note,
      'Cut the spare from the same sheet.'
    );
    note.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await named('Save comment');
  await named('Go back to review part');
  await named('Save', host.querySelector('.ghbar')!);
  const saved = vi.mocked(api.saveProject).mock.lastCall![0];
  expect(saved.parts[0]).toMatchObject({
    id: initial.parts[0].id,
    reviewed: true,
    quantity: 4,
    spare: 0,
    spareOverride: false,
    cut: 2,
    notes: 'Cut the spare from the same sheet.',
  });
  expect(saved.parts[1].notes).toBe(initial.parts[1].notes);
  await named('Cuts & comments');
  expect(host.querySelector<HTMLTextAreaElement>('#tracker-comment')!.value).toBe(saved.parts[0].notes);
  await click('[aria-label="Cut status"] [role="tab"]:last-child');
  await click('.tracker-queue .part-data-row .stock-detail');
  expect(host.querySelector('.tracker-queue [aria-current="true"]')?.textContent).toBe(initial.parts[1].name);
  expect(viewer.getAttribute('data-selected')).toBe(initial.parts[1].id);
  expect(host.querySelector('.tracker-entry h3')?.textContent).toBe(initial.parts[1].name);
});

it('shortens hashes in the previous totals table and commit message while preserving its link', async () => {
  const p = project('main'),
    sha = 'a'.repeat(40),
    revision = 'b'.repeat(64),
    at = '2026-01-02T12:00:00Z';
  p.recordedCommits = [{ sha, message: 'Merge ' + sha, author: 'Team', date: at }];
  p.cutHistory = [
    {
      id: 'old',
      name: 'Rib',
      partId: p.parts[0].id,
      material: 'Balsa',
      required: 2,
      spare: 0,
      cut: 1,
      at,
      commit: sha,
      revision,
      reason: 'updated',
    },
  ];
  await render(p);
  await named('History');
  const view = host.querySelector('.history-list')!;
  expect(view.textContent).not.toContain(sha);
  expect(view.textContent).not.toContain(revision);
  expect(view.querySelector('a')?.href).toContain(sha);
  expect(view.querySelector('.history-totals code')?.textContent).toBe('bbbbbbb');
});
it('opens part history on all branch commits, retries an older page, and can narrow it to a CAD file', async () => {
  const initial = project('main'),
    part = initial.parts[0],
    file = 'Wing/Rib.SLDPRT';
  part.git = {
    key: 'rib',
    path: file,
    configuration: 'Default',
    files: [file],
    fingerprint: 'a'.repeat(64),
    geometry: 'b'.repeat(64),
  };
  const makeCommit = (digit: string, message: string) => ({
    sha: digit.repeat(40),
    message,
    author: 'Team',
    date: '2026-12-01T12:00:00Z',
  });
  const previous = makeCommit('a', 'Previously checked revision'),
    head = makeCommit('b', 'Update team instructions'),
    older = makeCommit('c', 'Add wing rib');
  initial.gitSource!.head = previous;
  initial.recordedCommits = [previous];
  let failOlder = true;
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: false });
  api.githubHistory = vi.fn(async (_repo, ref, path, page) => {
    if (path === file) return { headSha: head.sha, commits: [older], hasMore: false };
    if (page === 1) return { headSha: head.sha, commits: [head, previous], hasMore: true };
    expect(ref).toBe(head.sha);
    if (failOlder) {
      failOlder = false;
      throw new Error('Connection interrupted');
    }
    return { headSha: head.sha, commits: [previous, older], hasMore: false };
  });
  await render(initial);
  await click('.part-row');
  await click('[aria-label="Part history"]');
  expect(api.githubHistory).toHaveBeenCalledWith('team/plane', 'main', undefined, 1);
  expect(host.querySelector('.history-list')?.textContent).toContain(head.message);
  expect(host.querySelector('.history-notice[role="alert"]')?.textContent).toContain(
    'Connection interrupted'
  );
  await named('Retry');
  await named('Commits', host.querySelector('dialog')!);
  const subjects = () => [...host.querySelectorAll('.history-entry strong')].map((node) => node.textContent);
  expect(subjects()).toHaveLength(3);
  expect(subjects()).toContain(older.message);
  const scope = host.querySelector<HTMLSelectElement>('[aria-label="Commit scope"]')!;
  await act(async () => {
    scope.value = file;
    scope.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(subjects()).toEqual([older.message]);
  expect(api.githubHistory).toHaveBeenCalledWith('team/plane', 'main', file, 1);
});

it('shows unmerged commits from other branches in project history and lists shared ancestors once', async () => {
  const initial = project('main');
  const commit = (digit: string, message: string) => ({
    sha: digit.repeat(40),
    message,
    author: 'Team',
    date: '2026-12-01T12:00:00Z',
  });
  const main = commit('a', 'Merge the latest wing'),
    feature = commit('b', 'Prototype a new spar'),
    common = commit('c', 'Initial design');
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: false });
  api.githubBranchHeads = vi.fn(async () => [
    { name: 'feature', sha: feature.sha },
    { name: 'main', sha: main.sha },
    { name: 'old', sha: common.sha },
  ]);
  api.githubHistory = vi.fn(async (_repo, ref) => ({
    headSha: ref,
    commits: [ref === main.sha ? main : feature, common],
    hasMore: false,
  }));
  await render(initial);
  await click('[aria-label="Project history"]');
  await named('Commits', host.querySelector('dialog')!);
  expect(host.querySelector<HTMLSelectElement>('[aria-label="Commit scope"]')?.value).toBe('repository');
  expect(vi.mocked(api.githubHistory).mock.calls.map((call) => call[1])).toEqual([main.sha, feature.sha]);
  const subjects = [...host.querySelectorAll('.history-entry strong')].map((node) => node.textContent);
  expect(subjects.sort()).toEqual([main.message, feature.message, common.message].sort());
});

it('shows elapsed time and measured preparation progress, then clears it', async () => {
  let publish!: Parameters<NonNullable<Bridge['onPreparationProgress']>>[0];
  api.onPreparationProgress = (callback) => {
    publish = callback;
    return () => {};
  };
  await render(project());
  const started = Date.now() - 65000;
  act(() => publish({ started, message: 'Opening Wing_Assembly.SLDASM' }));
  const panel = host.querySelector('.preparation-progress')!;
  expect(panel.textContent).toContain('1:05 elapsed');
  expect(panel.querySelector('progress')?.hasAttribute('value')).toBe(false);
  act(() => publish({ started, message: 'Exporting rib to STEP', completed: 2, total: 7 }));
  expect(panel.textContent).toContain('Exporting rib to STEP');
  expect(panel.querySelector('progress')?.value).toBe(2);
  expect(panel.querySelector('progress')?.max).toBe(7);
  act(() => publish(null));
  expect(host.querySelector('.preparation-progress')).toBeNull();
});

it('keeps part navigation in the viewer when the inspector opens and closes', async () => {
  await render(project());
  const nav = host.querySelector('[data-testid="viewer"] .part-navigation');
  expect(nav).not.toBeNull();
  expect(host.querySelector('.inspector')).toBeNull();
  expect(nav?.querySelector('span')?.textContent).toBe('2 visible');
  await click('[aria-label="Next part"]');
  expect(host.querySelector('.inspector')).not.toBeNull();
  expect(host.querySelectorAll('.part-navigation')).toHaveLength(1);
  expect(nav?.querySelector('span')?.textContent).toBe('1 of 2');
  await click('[aria-label="Next part"]');
  expect(nav?.querySelector('span')?.textContent).toBe('2 of 2');
  await click('[aria-label="Previous part"]');
  expect(nav?.querySelector('span')?.textContent).toBe('1 of 2');
  await click('.close-part');
  expect(host.querySelector('.inspector')).toBeNull();
  expect(host.querySelector('[data-testid="viewer"] .part-navigation')).toBe(nav);
  expect(nav?.querySelector('span')?.textContent).toBe('2 visible');
});

it('reveals excluded parts on selection by row, button or keyboard without including them', async () => {
  const p = project();
  p.parts[1].included = false;
  localStorage.setItem('cutpilot-hide-excluded', 'true');
  await render(p);
  const toggle = '[aria-label="Hide excluded"]';
  const hidden = () => host.querySelector(toggle)?.getAttribute('aria-pressed');
  const excluded = '.part-row.is-excluded';
  await click('.part-row:not(.is-excluded)');
  expect(hidden()).toBe('true');
  await click(excluded);
  expect(hidden()).toBe('false');
  expect(localStorage.getItem('cutpilot-hide-excluded')).toBe('false');
  expect(host.querySelector(excluded)?.getAttribute('aria-pressed')).toBe('true');
  await click('[aria-label="Previous part"]');
  expect(hidden()).toBe('false');
  await click(toggle);
  expect(hidden()).toBe('true');
  await click('[aria-label="Next part"]');
  expect(hidden()).toBe('false');
  await click('[aria-label="Previous part"]');
  await click(toggle);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
  });
  expect(hidden()).toBe('false');
  expect(host.querySelector(excluded)?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector('[data-testid="viewer"]')?.getAttribute('data-selected')).toBe(p.parts[1].id);
});

it('navigates only the visible tracker queue and keeps the position of a just-completed part', async () => {
  const p = project();
  p.parts = ['Root', 'Middle', 'Tip', 'Tail'].map((name, i) => ({
    ...p.parts[0],
    name,
    id: 'rib-' + i,
    assemblyPath: (i === 3 ? 'Tail/' : 'Wing/') + name,
    cut: 0,
    quantity: 1,
    spare: 0,
    included: true,
  }));
  await render(p);
  const current = () => host.querySelector('.tracker-entry h3')?.textContent;
  const key = async (key: string, target: EventTarget = window) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
  };
  const nav = () => host.querySelector('[data-testid="viewer"] .part-navigation span')?.textContent;
  await click('[data-page="tracker"]');
  expect(host.querySelectorAll('.part-navigation')).toHaveLength(1);
  expect(nav()).toBe('4 visible');
  await click('.tracker-queue [title="Tail"].table-folder-toggle');
  expect(nav()).toBe('3 visible');
  await click('[aria-label="Next part"]');
  expect(current()).toBe('Root');
  await key('ArrowDown');
  expect(current()).toBe('Middle');
  await key('ArrowUp', host.querySelector('#tracker-comment')!);
  expect(current()).toBe('Middle');
  await click('[aria-label="Increase cut quantity"]');
  expect(nav()).toBe('2 visible');
  await click('[aria-label="Next part"]');
  expect(current()).toBe('Tip');
  expect(nav()).toBe('2 of 2');
  await key('ArrowUp');
  expect(current()).toBe('Root');
  await click('.queue-tabs [role="tab"]:last-child');
  expect(nav()).toBe('1 visible');
  await key('ArrowDown', host.querySelector('.queue-tabs [role="tab"]:last-child')!);
  expect(current()).toBe('Middle');
  expect(nav()).toBe('1 of 1');
  const input = host.querySelector<HTMLInputElement>('[aria-label="Search queue"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'nonexistent');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(nav()).toBe('0 visible');
  expect(host.querySelectorAll('.part-navigation button:disabled')).toHaveLength(2);
  await click('[data-page="parts"]');
  expect(nav()).toBe('2 of 4');
  await click('[data-page="settings"]');
  expect(host.querySelector('.part-navigation')).toBeNull();
});

it('keeps the unfinished queue open after completion and lets the operator continue', async () => {
  const p = project();
  p.parts[0] = { ...p.parts[0], quantity: 2, spare: 0, cut: 1, reviewed: false };
  p.parts[1] = { ...p.parts[1], cut: 0, included: true };
  await render(p);
  expect(host.querySelector('.inspector')).toBeNull();
  await click('.part-row');
  await click('.close-part');
  expect(host.querySelector('.inspector')).toBeNull();
  await click('.part-row');
  await named('Cuts & comments');
  await click('[aria-label="Increase cut quantity"]');
  expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('Uncut');
  expect(host.querySelector('.tracker-entry h3')?.textContent).toBe(p.parts[0].name);
  expect(host.querySelector('.tracker-entry')?.textContent).not.toMatch(/Next part|Rev /);
  expect(host.querySelector('[aria-label="Open CAD file"]')).toBeNull();
  await click('.tracker-queue .table-part-preview');
  expect(host.querySelector('.tracker-entry h3')?.textContent).toBe(p.parts[1].name);
});

it.each([true, false])(
  'compares the old and new profile and saves the reuse decision (%s)',
  async (reuse) => {
    const p = project(),
      part = p.parts[0];
    part.previousCut = {
      profile: structuredClone(part.profile!),
      material: 'Balsa',
      cut: 2,
      revision: 'previous',
      thickness: part.thickness,
    };
    part.cut = 0;
    await render(p);
    await click('.part-row');
    expect(host.querySelectorAll('.compare-profiles svg')).toHaveLength(2);
    await named(reuse ? 'Reuse 2 pieces' : 'Start at zero');
    await named('Save', host.querySelector('.ghbar')!);
    const saved = vi.mocked(api.saveProject).mock.lastCall![0].parts[0];
    expect(saved.cut).toBe(reuse ? 2 : 0);
    expect(saved.previousCut).toBeUndefined();
    expect(saved.reviewed).toBe(false);
  }
);
it.each([
  ['dark', '#d29922', 'rgb(210, 153, 34)'],
  ['light', '#d97706', 'rgb(217, 119, 6)'],
])(
  'matches the %s branch color in settings and keeps the branch in the top bar on Cut tracker',
  async (theme, hex, rgb) => {
    localStorage.setItem('cutpilot-theme', theme);
    vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
    await render(project('Prototype-1'));
    const rootColor = host.querySelector<HTMLElement>('.appmain')!.style.getPropertyValue('--branch-color');
    expect(rootColor).toBe(hex);
    expect(host.querySelector<HTMLElement>('.branchselect .gselect-mark')!.style.color).toBe(rgb);
    await click('[data-page="settings"]');
    expect(host.querySelector<HTMLElement>('.repobranch')!.style.color).toBe('var(--branch-color)');
    await click('[data-page="tracker"]');
    expect(host.querySelector('.ghbar [aria-label="Current branch"]')?.textContent).toContain('Prototype-1');
    expect(host.querySelector('.tracker-browser')!.textContent).not.toContain('Prototype-1');
    expect(host.querySelectorAll('.tracker-browser [role="tab"]')).toHaveLength(2);
    expect(api.githubBranches).toHaveBeenCalledTimes(1);
  }
);

function syncPreference(p: Project) {
  const source = p.gitSource!;
  return (
    'cutpilot.team.' +
    JSON.stringify([
      source.repository.toLowerCase(),
      source.branch,
      source.assembly,
      source.configuration || '',
    ])
  );
}
function optOut(p: Project) {
  localStorage.setItem(syncPreference(p), 'off');
}
function preparedProject() {
  const p = project('main'),
    file = 'Rib.SLDPRT';
  p.gitSource!.files[file] = 'b'.repeat(40);
  const part = p.parts[0];
  part.git = {
    key: 'rib',
    path: file,
    configuration: 'Default',
    files: [file],
    fingerprint: 'c'.repeat(64),
    geometry: 'd'.repeat(64),
  };
  part.instances = [{ id: 'rib-1', assemblyPath: 'Rib', mesh: part.mesh }];
  part.revision = part.git.fingerprint;
  p.parts = [part];
  return p;
}
it('queues Required for the linked sheet when applying two sets in the copies dialog', async () => {
  const p = preparedProject();
  const { sheetPartKey } = await import('./sheets');
  const part = p.parts[0];
  Object.assign(part, { quantity: 1, cut: 2, spare: 0 });
  p.googleSheet = {
    spreadsheetId: 'A'.repeat(32),
    title: 'Tail',
    url: 'https://docs.google.com/spreadsheets/d/' + 'A'.repeat(32),
    partSheetId: 1,
    logSheetId: 2,
    keys: [sheetPartKey(part.id, part.revision)],
  };
  await render(p);
  await click('.copies-badge');
  await click('[aria-label="Increase assembly copies"]');
  await named('Apply', host.querySelector('.copies-dialog')!);
  await named('Save');
  expect(vi.mocked(api.saveProject).mock.calls.at(-1)?.[0].pendingPartUpdates?.[0]).toMatchObject({
    quantityId: expect.any(String),
    part: { id: part.id, quantity: 2, cut: 2 },
  });
});
it('shows saved subassembly cuts when opening a full assembly and keeps them separate from added copies', async () => {
  const full = preparedProject(),
    s = full.gitSource!,
    part = full.parts[0],
    path = 'Wing.SLDASM';
  part.cut = 0;
  part.quantity = 1;
  part.spare = 0;
  part.spareOverride = true;
  part.instances![0].assemblyPath = 'Wing-1/Rib-1';
  s.files[path] = 'e'.repeat(40);
  s.assemblyFiles.push(path);
  s.subassemblies = [{ path, name: 'Wing-1', configuration: 'Default' }];
  api.subassemblyCuts = vi.fn().mockResolvedValue([
    {
      branch: s.branch,
      assembly: path,
      configuration: 'Default',
      files: s.files,
      parts: [{ ...part, key: part.git!.key, geometry: part.git!.geometry, cut: 1, mode: '' }],
    },
  ]);
  await render(full);
  expect(host.querySelector('.part-row .row-qty')?.textContent).toContain('1 / 1');
  expect(host.querySelector('.copies-badge')?.textContent).toBe('1 copy');
  await click('.copies-badge');
  await click('[aria-label="Increase assembly copies"]');
  expect(host.querySelector('.part-row .row-qty')?.textContent).toContain('1 / 1');
  await named('Apply', host.querySelector('.copies-dialog')!);
  expect(host.querySelector('.copies-badge')?.textContent).toBe('2 copies');
  await click('.copies-badge');
  await click('[aria-label="Decrease assembly copies"]');
  await named('Cancel', host.querySelector('.copies-dialog')!);
  expect(host.querySelector('.part-row .row-qty')?.textContent).toContain('1 / 2');
  await click('.part-row');
  await named('Cuts & comments');
  expect(host.querySelector('.tracker-entry')?.textContent).toContain('1 from linked assemblies');
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Decrease cut quantity"]')?.disabled).toBe(true);
});
it('uses a saved workspace for an unchanged SolidLocker handoff without starting SolidWorks', async () => {
  const p = preparedProject(),
    s = p.gitSource!;
  entries.set(s.branch, p);
  api.nextLaunch = vi
    .fn()
    .mockResolvedValueOnce({ repository: s.repository, branch: s.branch, assembly: s.assembly })
    .mockResolvedValue(null);
  api.githubCheck = vi
    .fn()
    .mockResolvedValue({ files: { ...s.files }, commit: 'f'.repeat(40), checkedAt: s.checkedAt });
  api.githubUseExistingSignIn = vi.fn(async () => ({ login: 'team', signedIn: true, canPrepare: true }));
  api.githubPrepare = vi.fn();
  await render();
  expect(api.githubCheck).toHaveBeenCalledOnce();
  expect(api.githubPrepare).not.toHaveBeenCalled();
  expect(entries.get(s.branch)?.gitSource?.preparedCommit).toBe('f'.repeat(40));
});
it('imports sheet edits into the active GitHub team while keeping unsent cuts on their own timer', async () => {
  vi.useFakeTimers();
  const { snapshot } = await import('./production');
  const { reportSeed } = await import('./teamReport');
  const p = preparedProject(),
    s = p.gitSource!;
  p.teamSheetId = 'Z'.repeat(32);
  const link = {
    spreadsheetId: p.teamSheetId,
    url: 'https://docs.google.com/spreadsheets/d/' + p.teamSheetId + '/edit#gid=8',
  };
  const seen = reportSeed(p, link);
  p.teamBase = { ...snapshot(p), report: seen };
  const row = structuredClone(seen.rows[0]);
  localStorage.setItem(
    'cutpilot.team.' + JSON.stringify([s.repository, s.branch, s.assembly, s.configuration]),
    'on'
  );
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  vi.mocked(api.googleStatus).mockResolvedValue({
    signedIn: true,
    email: 'person@example.com',
    configured: true,
  });
  api.googleReport = vi.fn(async () => ({ ...link, rows: [structuredClone(row)] }));
  let remote = p.teamBase;
  api.productionRead = vi.fn(async () => ({
    head: 'base',
    spreadsheetId: p.teamSheetId,
    assembly: structuredClone(remote),
  }));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, a) => {
    remote = structuredClone(a);
    return { head: 'next' };
  });
  await render(p);
  const advance = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
  await advance();
  expect(api.googleReport).toHaveBeenCalled();
  expect(api.productionWrite).not.toHaveBeenCalled();
  row.cut = 2;
  row.notes = 'Cutter one';
  row.material = 'Basswood';
  row.stockThickness = 3.175;
  await advance();
  expect(remote.parts[0]).toMatchObject({
    cut: 2,
    notes: 'Cutter one',
    material: 'Basswood',
    stockThickness: 3.175,
    reviewed: false,
  });
  expect(remote.events).toHaveLength(1);
  expect(remote.events[0]).toMatchObject({ delta: 1, by: 'Google Sheets' });
  await advance();
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
  await click('[data-page="tracker"]');
  await click('.part-data-row');
  await click('[aria-label="Increase cut quantity"]');
  row.notes = 'Second update';
  await advance();
  expect(remote.parts[0]).toMatchObject({ cut: 2, notes: 'Second update' });
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall![0].parts[0]).toMatchObject({
    cut: 3,
    notes: 'Second update',
  });
});

it('rechecks a competing report import and refuses stale counts or altered identities', async () => {
  const { snapshot, receive } = await import('./production');
  const { reportSeed, syncReport } = await import('./teamReport');
  const p = preparedProject();
  p.teamSheetId = 'x'.repeat(28);
  const link = { spreadsheetId: p.teamSheetId, url: 'sheet#gid=9' };
  const seen = reportSeed(p, link);
  p.teamBase = { ...snapshot(p), report: seen };
  const row = structuredClone(seen.rows[0]);
  let remote = p.teamBase;
  api.googleReport = vi.fn(async () => ({ ...link, rows: [structuredClone(row)] }));
  api.productionRead = vi.fn(async () => ({
    head: 'a',
    assembly: structuredClone(remote),
    spreadsheetId: p.teamSheetId,
  }));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, assembly) => {
    remote = structuredClone(assembly);
    return { conflict: true };
  });
  const run = (project: Project) => syncReport(api, project, () => true);
  row.cut = 2;
  const result = await run(p);
  expect(result?.team?.parts[0].cut).toBe(2);
  expect(result?.team?.events).toHaveLength(1);
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
  const current = receive(p, remote);
  remote.parts[0].cut = 3;
  row.cut = 4;
  await expect(run(current)).rejects.toThrow(/both the tracker and Sheets/);
  row.cut = 2;
  row.name = 'Replaced';
  await expect(run(current)).rejects.toThrow(/label/);
  row.revision = 'bad';
  await expect(run(current)).rejects.toThrow(/revision/);
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
});

it('previews divergent legacy reports before import and catches edits immediately after a fresh publish', async () => {
  const { snapshot } = await import('./production');
  const { reportSeed, syncReport, reportPreview } = await import('./teamReport');
  const p = preparedProject();
  p.teamSheetId = 'g'.repeat(30);
  p.teamBase = snapshot(p);
  const link = { spreadsheetId: p.teamSheetId, url: 'sheet#gid=99', publication: 'new' };
  const published = reportSeed(p, link);
  const report = { ...link, rows: [{ ...published.rows[0], notes: 'Changed', cut: 2 }] };
  api.googleReport = vi.fn().mockResolvedValue(report);
  api.productionRead = vi
    .fn()
    .mockResolvedValue({ head: 'one', assembly: p.teamBase, spreadsheetId: p.teamSheetId });
  api.productionWrite = vi.fn().mockResolvedValue({ head: 'two' });
  expect((await syncReport(api, p, () => true))?.message).toContain('Preview edits');
  expect(reportPreview(p, report).changes).toHaveLength(1);
  expect(api.productionWrite).not.toHaveBeenCalled();
  p.reportSeed = published;
  const accepted = await syncReport(api, p, () => true);
  expect(accepted?.team?.parts[0]).toMatchObject({ notes: 'Changed', cut: 2 });
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
});

it('checks GitHub every 15 seconds and sends edits 30 seconds after the first change by default', async () => {
  vi.useFakeTimers();
  const p = preparedProject();
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = { head: null };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, assembly) => {
    remote = { head: 'published', assembly: structuredClone(assembly) };
    return { head: 'published' };
  });
  await render(p);

  vi.mocked(api.productionRead).mockClear();
  const advance = async (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await advance(14999);
  expect(api.productionRead).not.toHaveBeenCalled();
  await advance(1);
  expect(api.productionRead).toHaveBeenCalledOnce();
  await click('[data-page="tracker"]');
  await click('.part-data-row');
  await click('[aria-label="Increase cut quantity"]');
  await advance(20000);
  await click('[aria-label="Increase cut quantity"]');
  await advance(9999);
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(api.productionWrite).toHaveBeenCalledTimes(2);
  expect(remote.assembly?.parts[0].cut).toBe(3);
});

it('changes the live team check interval and batches edits independently', async () => {
  vi.useFakeTimers();
  const p = preparedProject();
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = { head: null };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, assembly) => {
    remote = { head: 'published', assembly: structuredClone(assembly) };
    return { head: 'published' };
  });
  await render(p);

  await click('[data-page="settings"]');
  const interval = host.querySelector('[aria-label="Team sync check interval"]')!;
  const delay = host.querySelector('[aria-label="Team sync edit delay"]')!;
  expect(interval.querySelector('.active')?.textContent).toBe('15 s');
  expect(delay.querySelector('.active')?.textContent).toBe('30 s');
  await named('30 s', interval);
  await named('1 min', delay);
  expect(localStorage.getItem('cutpilot.team.pollMs')).toBe('30000');
  expect(localStorage.getItem('cutpilot.team.delayMs')).toBe('60000');
  vi.mocked(api.productionRead).mockClear();
  const advance = async (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await advance(29999);
  expect(api.productionRead).not.toHaveBeenCalled();
  await advance(1);
  expect(api.productionRead).toHaveBeenCalledOnce();
  await click('[data-page="tracker"]');
  await click('.part-data-row');
  await click('[aria-label="Increase cut quantity"]');
  await advance(59999);
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(api.productionWrite).toHaveBeenCalledTimes(2);
});

it('keeps previously selected team sync intervals', async () => {
  localStorage.setItem('cutpilot.team.pollMs', '300000');
  localStorage.setItem('cutpilot.team.delayMs', '1500');
  await render(preparedProject());
  await click('[data-page="settings"]');
  expect(host.querySelector('[aria-label="Team sync check interval"] .active')?.textContent).toBe('5 min');
  expect(host.querySelector('[aria-label="Team sync edit delay"] .active')?.textContent).toBe('1.5 s');
});

async function enterSheetLink(value: string) {
  const input = host.querySelector<HTMLInputElement>('[aria-label="Google Sheets link"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function sheetFixture(p: Project, spreadsheetId: string) {
  const { id, revision } = p.parts[0];
  return {
    link: {
      spreadsheetId,
      title: 'Team ' + spreadsheetId[0],
      url: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit#gid=42',
      partSheetId: 42,
      logSheetId: 43,
      keys: [id.length + ':' + id + ':' + revision],
    },
    rows: [{ partId: id, revision, cut: 2, name: 'Shared rib' }],
    acknowledged: [],
    syncedAt: new Date().toISOString(),
  };
}
function signInTeam() {
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  vi.mocked(api.googleStatus).mockResolvedValue({
    signedIn: true,
    email: 'pilot@example.com',
    configured: true,
  });
}

it('joins GitHub automatically, shows the connected tracker and keeps the opt-out when reopened', async () => {
  const { snapshot } = await import('./production');
  const p = preparedProject(),
    spreadsheetId = 'A'.repeat(32);
  p.parts[0].cut = 0;
  const team = snapshot(p);
  team.parts[0].cut = 2;
  signInTeam();
  api.productionRead = vi
    .fn()
    .mockResolvedValue({ head: 'team', assembly: team, spreadsheetId, stepShared: true });
  api.productionWrite = vi.fn();
  api.googleReport = vi.fn().mockResolvedValue(sheetFixture(p, spreadsheetId).link);
  api.googleFind = vi.fn().mockResolvedValue(null);
  await render(p);
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall![0].parts[0].cut).toBe(2);
  await click('.team-button');
  expect(host.querySelector('.github-section .sync-badge')?.textContent).toBe('In sync');
  expect(host.querySelector('.team-sheets .sync-badge')?.textContent).toBe('Connected');
  await named('Stop sync');
  expect(localStorage.getItem(syncPreference(p))).toBe('off');
  vi.mocked(api.openProject).mockResolvedValueOnce({
    ...structuredClone(p),
    importedAt: '2026-12-18T00:00:00Z',
  });
  await act(async () => vi.mocked(api.onMenuAction).mock.calls[0][0]('open'));
  await click('.team-button');
  expect(host.querySelector('.github-section .sync-badge')?.textContent).toBe('Off');
  expect(api.productionWrite).not.toHaveBeenCalled();
});
it('keeps divergent local cuts until the operator explicitly chooses team counts', async () => {
  const { snapshot } = await import('./production');
  const p = preparedProject(),
    team = snapshot(p);
  team.parts[0].cut = 2;
  signInTeam();
  const spreadsheetId = 'C'.repeat(32);
  api.productionRead = vi
    .fn()
    .mockResolvedValue({ head: 'team', assembly: team, stepShared: true, spreadsheetId });
  api.googleReport = vi.fn().mockResolvedValue(sheetFixture(p, spreadsheetId).link);
  api.productionWrite = vi.fn();
  await render(p);
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall![0].parts[0].cut).toBe(1);
  await click('.team-button');
  expect(host.querySelector('.github-error')?.textContent).toContain('Local cut counts differ');
  await named('Use team counts');
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall![0].parts[0].cut).toBe(2);
  expect(api.productionWrite).not.toHaveBeenCalled();
});
it('never shares a private spreadsheet during automatic startup', async () => {
  const p = preparedProject();
  p.googleSheet = sheetFixture(p, 'P'.repeat(32)).link;
  signInTeam();
  api.productionRead = vi.fn().mockResolvedValue({ head: null, stepBytes: 500 });
  api.productionWrite = vi.fn();
  await render(p);
  await click('.team-button');
  expect(host.querySelector('.github-error')?.textContent).toContain('Share or unlink');
  expect(host.querySelector('.team-sheets .sync-badge')?.textContent).toBe('Connected');
  expect(api.productionWrite).not.toHaveBeenCalled();
  expect(api.productionSetSheet).not.toHaveBeenCalled();
});
it('starts a new GitHub tracker with existing spreadsheet totals and the prepared STEP', async () => {
  const p = preparedProject(),
    spreadsheetId = 'B'.repeat(32);
  p.parts[0].cut = 0;
  signInTeam();
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = {
    head: 'first',
    spreadsheetId,
    stepBytes: 500,
  };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.googleFind = vi.fn(async () => sheetFixture(p, spreadsheetId));
  api.googleReport = vi.fn().mockResolvedValue(sheetFixture(p, spreadsheetId).link);
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, assembly) => {
    remote = { head: 'next', spreadsheetId, assembly, stepShared: true };
    return { head: 'next' };
  });
  await render(p);
  expect(remote.assembly?.parts[0]).toMatchObject({ name: 'Shared rib', cut: 2 });
  expect(vi.mocked(api.productionWrite).mock.calls[0].slice(3)).toEqual([spreadsheetId, true]);
  expect(api.productionSetSheet).not.toHaveBeenCalled();
});

it('loads the team side view without sending a personal taper preference to GitHub', async () => {
  const { snapshot } = await import('./production');
  const p = preparedProject(),
    part = p.parts[0];
  part.profileOptions = {
    side: { ...part.profile!, method: 'side-view' },
    larger: { ...part.profile!, method: 'larger-face' },
    smaller: { ...part.profile!, method: 'smaller-face' },
  };
  part.profile = part.profileOptions.side;
  const team = snapshot(p);
  localStorage.setItem('cutpilot-taper-mode', 'larger');
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: false });
  api.productionRead = vi.fn().mockResolvedValue({ head: 'team', assembly: team, stepShared: true });
  api.productionWrite = vi.fn();
  await render(p);
  await click('.team-button');
  expect(host.querySelector('.github-section')?.textContent).toContain('In sync');
  expect(host.querySelector('.github-section')?.textContent).not.toContain('Everyone with repository access');
  await click('[aria-label="Close Team sync"]');
  expect(host.querySelector('.team-dialog')).toBeNull();
  await click('[data-page="settings"]');
  const current = () => host.querySelector('[aria-label="Tapered part profile"] .active')?.textContent;
  expect(current()).toBe('Export side view');
  expect(localStorage.getItem('cutpilot-taper-mode')).toBe('larger');
  await named('Save', host.querySelector('.ghbar')!);
  const saved = vi.mocked(api.saveProject).mock.lastCall![0];
  expect(saved.parts[0].profile?.method).toBe('side-view');
  expect(saved.parts[0].cut).toBe(part.cut);
  expect(api.productionWrite).not.toHaveBeenCalled();
  vi.mocked(api.openProject).mockResolvedValueOnce(structuredClone(saved));
  await act(async () => vi.mocked(api.onMenuAction).mock.calls[0][0]('open'));
  await click('[data-page="settings"]');
  expect(current()).toBe('Export side view');
  expect(api.productionWrite).not.toHaveBeenCalled();
  await named('Keep smaller');
  expect(current()).toBe('Keep smaller');
  expect(localStorage.getItem('cutpilot-taper-mode')).toBe('larger');
});
it('keeps spreadsheet drafts out of GitHub cut and STEP sharing', async () => {
  const p = preparedProject();
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  api.productionRead = vi.fn().mockResolvedValue({ head: null, stepBytes: 123456 });
  api.productionWrite = vi.fn().mockResolvedValue({ head: 'first' });
  optOut(p);
  await render(p);
  await click('[data-page="tracker"]');
  expect(host.querySelector('.cut-tracker .sheet-trigger, .cut-tracker .queue-files')).toBeNull();
  await click('.team-button');
  expect([...host.querySelectorAll('.sync-section h3')].map((el) => el.textContent)).toEqual([
    'GitHub',
    'Google Sheets',
  ]);
  expect(host.querySelector('.tracker-help')?.textContent).toBe(
    'Use a spreadsheet you can edit. Each branch has its own tab.'
  );
  await enterSheetLink(
    'https://docs.google.com/spreadsheets/d/' + 'Y'.repeat(36) + '/edit?resourcekey=private#gid=42'
  );
  expect(host.querySelector<HTMLInputElement>('.github-section input[type=checkbox]')!.checked).toBe(true);
  await named('Sync cuts and STEP files');
  expect(vi.mocked(api.productionWrite).mock.calls[0].slice(3)).toEqual([undefined, true]);
  expect(api.productionSetSheet).not.toHaveBeenCalled();
});

it('links, confirms repository-wide removal and relinks without publishing any assembly or credentials', async () => {
  const p = preparedProject(),
    first = 'A'.repeat(32),
    second = 'B'.repeat(32);
  signInTeam();
  let shared: string | null = null;
  api.productionRead = vi.fn(async () => ({
    head: 'team',
    spreadsheetId: shared ?? undefined,
    spreadsheetUnlinked: !shared,
  }));
  api.productionSetSheet = vi.fn(async (_source, previous, next) => {
    expect(previous).toBe(shared);
    shared = next;
  });
  api.productionWrite = vi.fn();
  api.googleConnect = vi
    .fn()
    .mockResolvedValueOnce(sheetFixture(p, first))
    .mockResolvedValueOnce(sheetFixture(p, second));
  optOut(p);
  await render(p);
  await click('.team-button');
  for (const id of [first, second]) {
    await enterSheetLink('https://docs.google.com/spreadsheets/d/' + id + '/edit?resourcekey=private#gid=42');
    await named('Link spreadsheet');
    expect(shared).toBe(id);
    expect(host.querySelector('.sheet-name')?.textContent).toContain('Team ' + id[0]);
    if (id === first) {
      await named('Unlink');
      expect(shared).toBe(first);
      await named('Unlink for everyone');
      expect(shared).toBeNull();
      expect(host.querySelector<HTMLInputElement>('.sheet-url input')?.value).toBe('');
    }
  }
  expect(api.productionWrite).not.toHaveBeenCalled();
  expect(vi.mocked(api.productionSetSheet).mock.calls.map((args) => args.slice(1))).toEqual([
    [null, first],
    [first, null],
    [null, second],
  ]);
  expect(JSON.stringify(vi.mocked(api.productionSetSheet).mock.calls)).not.toContain('resourcekey');
});

it('opens a repository tracker read-only, follows a replacement and forgets the previous link on removal', async () => {
  const p = preparedProject();
  signInTeam();
  let shared: string | undefined = 'A'.repeat(32);
  api.productionRead = vi.fn(async () => ({
    head: 'team',
    spreadsheetId: shared,
    spreadsheetUnlinked: !shared,
  }));
  api.googleFind = vi.fn(async (id) => sheetFixture(p, id));
  api.googleConnect = vi.fn();
  api.productionWrite = vi.fn();
  optOut(p);
  await render(p);
  expect(api.googleFind).toHaveBeenCalledWith(shared, expect.objectContaining({ branch: 'main' }));
  await named('Save', host.querySelector('.ghbar')!);
  expect(vi.mocked(api.saveProject).mock.lastCall![0].parts[0]).toMatchObject({ name: 'Shared rib', cut: 2 });
  await click('.team-button');
  expect(host.querySelector('.sheet-name')?.textContent).toContain('Team A');
  shared = 'B'.repeat(32);
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(host.querySelector('.sheet-name')?.textContent).toContain('Team B');
  shared = undefined;
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(host.querySelector('.sheet-name')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('.sheet-url input')?.value).toBe('');
  expect(api.googleConnect).not.toHaveBeenCalled();
  expect(api.productionSetSheet).not.toHaveBeenCalled();
  expect(api.productionWrite).not.toHaveBeenCalled();
});

it('shares a pre-existing local link only when requested and leaves it usable on a GitHub error', async () => {
  const p = preparedProject(),
    id = 'Z'.repeat(32);
  p.googleSheet = sheetFixture(p, id).link;
  signInTeam();
  api.productionRead = vi.fn().mockResolvedValue({ head: null });
  api.productionSetSheet = vi
    .fn()
    .mockRejectedValueOnce(new Error('Write access required'))
    .mockImplementationOnce(async () => {
      vi.mocked(api.productionRead).mockResolvedValue({ head: 'linked', spreadsheetId: id });
    });
  optOut(p);
  await render(p);
  await click('.team-button');
  expect(api.productionSetSheet).not.toHaveBeenCalled();
  await named('Share link');
  expect(host.querySelector('.team-sheets [role=alert]')?.textContent).toContain('Write access required');
  expect(host.querySelector('.sheet-name')?.textContent).toContain('Team Z');
  await named('Share link');
  expect(api.productionSetSheet).toHaveBeenCalledWith(
    expect.objectContaining({ repository: 'team/plane' }),
    null,
    id
  );
  expect(host.querySelector('.team-sheets')?.textContent).not.toContain('Share link');
  expect(host.querySelector('.sheet-name')?.textContent).toContain('Team Z');
});

it('does not send queued cuts to a newly shared spreadsheet', async () => {
  const p = preparedProject();
  p.teamSheetId = 'A'.repeat(32);
  p.googleSheet = sheetFixture(p, p.teamSheetId).link;
  p.pendingCuts = [
    {
      id: 'pending-1',
      partId: p.parts[0].id,
      revision: p.parts[0].revision,
      at: new Date().toISOString(),
      delta: 1,
    },
  ];
  signInTeam();
  api.productionRead = vi.fn().mockResolvedValue({ head: 'next', spreadsheetId: 'B'.repeat(32) });
  api.googleFind = vi.fn();
  await render(p);
  await click('.team-button');
  expect(host.querySelector('.sheet-name')?.textContent).toContain('Team A');
  expect(host.querySelector('.team-sheets [role=alert]')?.textContent).toContain('previous spreadsheet');
  expect(api.googleFind).not.toHaveBeenCalled();
});
it('shares only STEP files without joining an older tracker or publishing the local sheet', async () => {
  const { snapshot } = await import('./production');
  const p = preparedProject();
  const spreadsheetId = 'A'.repeat(32);
  p.googleSheet = {
    spreadsheetId,
    title: 'Laser',
    url: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit',
    partSheetId: 3,
    logSheetId: 4,
    keys: [],
  };
  const assembly = { ...snapshot(p), commit: 'a'.repeat(40) };
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  api.productionRead = vi.fn().mockResolvedValue({ head: 'old', stepBytes: 500, assembly });
  api.productionWrite = vi.fn();
  api.shareStep = vi.fn(async () => {
    vi.mocked(api.productionRead).mockResolvedValue({ head: 'new', stepShared: true, assembly });
    return { head: 'new' };
  });
  optOut(p);
  await render(p);
  await click('.team-button');
  await named('Share STEP files only');
  expect(api.shareStep).toHaveBeenCalledWith(
    expect.objectContaining({ assembly: p.gitSource!.assembly }),
    'old'
  );
  expect(JSON.stringify(vi.mocked(api.shareStep).mock.calls)).not.toContain(spreadsheetId);
  expect(api.productionWrite).not.toHaveBeenCalled();
  expect(host.querySelector('.team-dialog')?.textContent).toContain('STEP files are available');
  expect(host.querySelector('.team-dialog')?.textContent).toContain('Sync cuts and STEP files');
  expect(host.querySelector('.sheet-name')?.textContent).toContain(p.googleSheet.title);
});
it('remembers STEP opt-out across syncs and skips a teammate’s matching upload on retry', async () => {
  const p = preparedProject();
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = { head: null, stepBytes: 500 };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, assembly, _sheet, step) => {
    if (step) {
      remote = { ...remote, head: 'teammate', stepShared: true, stepBytes: undefined };
      return { conflict: true };
    }
    remote = { ...remote, assembly: structuredClone(assembly), head: 'first' };
    return { head: 'first' };
  });
  optOut(p);
  await render(p);
  const checkbox = '.team-dialog input[type=checkbox]';
  await click('.team-button');
  await click(checkbox);
  await named('Sync cuts only');
  expect(api.productionWrite).toHaveBeenCalledTimes(1);
  expect(vi.mocked(api.productionWrite).mock.calls[0][4]).toBe(false);
  await click('.team-button');
  expect(host.querySelector<HTMLInputElement>(checkbox)?.checked).toBe(false);
  await click(checkbox);
  await click('[aria-label="Close Team sync"]');
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(vi.mocked(api.productionWrite).mock.calls[1][4]).toBe(true);
  await click('.team-button');
  expect(host.querySelector('.team-dialog')?.textContent).toContain('STEP files are available');
  await named('Sync now');
  expect(api.productionWrite).toHaveBeenCalledTimes(2);
});
it('joins an identical first share that arrived while the dialog was open without uploading again', async () => {
  const p = preparedProject();
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = { head: null, stepBytes: 500 };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.productionWrite = vi.fn();
  optOut(p);
  await render(p);
  await click('.team-button');
  const { snapshot } = await import('./production');
  remote = { head: 'teammate', stepShared: true, assembly: { ...snapshot(p), updatedAt: 'now' } };
  await named('Sync cuts and STEP files');
  expect(api.productionWrite).not.toHaveBeenCalled();
  expect(host.querySelector('.team-dialog')).toBeNull();
  await click('.team-button');
  expect(host.querySelector('.team-dialog')?.textContent).toContain('Sync now');
});
it.each([true, false])(
  'only switches a live Sheet to reports after pending edits clear (pending %s)',
  async (pending) => {
    const p = preparedProject(),
      spreadsheetId = 'Z'.repeat(36);
    p.googleSheet = {
      spreadsheetId,
      title: 'LASER',
      url: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit#gid=2',
      partSheetId: 2,
      logSheetId: 3,
      keys: [],
    };
    if (pending)
      p.pendingCuts = [
        {
          id: 'cut',
          partId: p.parts[0].id,
          revision: p.parts[0].revision,
          at: new Date().toISOString(),
          delta: 1,
        },
      ];
    vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
    api.productionRead = vi.fn().mockResolvedValue({ head: null });
    api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_source, _head, assembly, id) => {
      vi.mocked(api.productionRead).mockResolvedValue({ head: 'first', assembly, spreadsheetId: id });
      return { head: 'first' };
    });
    optOut(p);
    await render(p);
    await click('.team-button');
    expect(host.querySelector('.sheet-name')?.textContent).toContain(p.googleSheet.title);
    await named('Sync cuts and STEP files');
    if (pending) {
      expect(api.productionWrite).not.toHaveBeenCalled();
      expect(host.querySelector('.team-dialog')?.textContent).toContain('Sync pending');
    } else {
      expect(vi.mocked(api.productionWrite).mock.calls[0].slice(3)).toEqual([spreadsheetId, false]);
      await click('[data-page="tracker"]');
      await click('.team-button');
      expect(host.querySelector('#sheet-panel')?.textContent).toContain('Publish report');
      expect(host.querySelector('#sheet-panel')?.textContent).toContain('Unlink');
    }
  }
);
it('keeps the selected part in place while connecting Sheets and restores focus when closed', async () => {
  api.googleConfigure = vi.fn().mockResolvedValue({ configured: true, signedIn: false, email: '' });
  api.googleSignIn = vi
    .fn()
    .mockResolvedValue({ configured: true, signedIn: true, email: 'test@example.com' });
  await render(project());
  await click('[data-page="tracker"]');
  await click('.part-data-row');
  const selection = host.querySelector('.tracker-entry');
  expect(selection).not.toBeNull();
  await click('.team-button');
  const dialog = host.querySelector<HTMLDialogElement>('dialog.team-dialog')!;
  expect(dialog.open).toBe(true);
  expect(host.querySelector('.tracker-entry')).toBe(selection);
  expect(host.querySelector('.tracker-content')?.hasAttribute('hidden')).toBe(false);
  await named('Choose client JSON…', dialog);
  await named('Sign in with Google', dialog);
  expect(dialog.textContent).toContain('test@example.com');
  await click('[aria-label="Close Team sync"]');
  expect(document.activeElement).toBe(host.querySelector('.team-button'));
  expect(host.querySelector('dialog.team-dialog')).toBeNull();
  await click('[data-page="settings"]');
  await named('Setup guide');
  expect(host.querySelector('.sheets-guide')?.textContent).toContain('Check spreadsheet access');
  expect(host.querySelector('.sheets-guide')?.textContent).not.toContain('Testing access can expire.');
  await named('Set up for a team');
  expect(host.querySelector('.sheets-guide')?.textContent).toContain('Create a desktop client');
});
it('picks up a team workbook while the tracker is open without connecting a Google account', async () => {
  const p = preparedProject(),
    id = 'z'.repeat(36);
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  api.productionRead = vi
    .fn()
    .mockResolvedValueOnce({ head: null })
    .mockResolvedValue({ head: 'second', spreadsheetId: id });
  api.googleConnect = vi.fn();
  optOut(p);
  await render(p);
  await click('[data-page="tracker"]');
  await click('.team-button');
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  expect(host.querySelector<HTMLInputElement>('[aria-label="Google Sheets link"]')?.value).toBe(
    'https://docs.google.com/spreadsheets/d/' + id + '/edit'
  );
  expect(api.googleConnect).not.toHaveBeenCalled();
});
it('finishes a pending cut before switching immediately from a full assembly to its child', async () => {
  const plane = preparedProject(),
    s = plane.gitSource!,
    path = 'Wing.SLDASM';
  const p = plane.parts[0];
  p.cut = 0;
  p.quantity = 1;
  p.spare = 0;
  p.spareOverride = true;
  p.instances![0].assemblyPath = 'Wing-1/Rib-1';
  s.files[path] = 'e'.repeat(40);
  s.assemblyFiles.push(path);
  s.subassemblies = [{ path, name: 'Wing-1', configuration: 'Default' }];
  const wing = structuredClone(plane);
  wing.gitSource = { ...s, assembly: path, assemblyFiles: [path], subassemblies: [] };
  wing.parts[0].instances![0].assemblyPath = 'Rib-1';
  api.githubPrepare = vi.fn(async () => wing);
  api.githubStatus = vi.fn(async () => ({ signedIn: true, login: 'pilot', canPrepare: true }));
  type Shared = Awaited<ReturnType<Bridge['productionRead']>>['assembly'];
  let shared: Shared, sharedWing: Shared;
  api.productionRead = vi.fn<Bridge['productionRead']>(async (source) =>
    source.assembly === path
      ? { head: 'next', assembly: sharedWing, children: shared ? [shared] : [] }
      : { head: 'current', assembly: shared }
  );
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (source, _h, a) => {
    if (source.assembly === path) sharedWing = structuredClone(a);
    else shared = structuredClone(a);
    return { head: 'next' };
  });
  await render(plane);

  await click('[data-page="tracker"]');
  await click('.part-data-row');
  await click('[aria-label="Increase cut quantity"]');
  await click('[aria-label="Current assembly"]');
  await named('Wing', document.querySelector('#model-list')!);
  expect(shared?.parts[0].cut).toBe(1);
  expect(sharedWing?.parts[0]).toMatchObject({ cut: 1, subassemblyCut: 1 });
  await named('Save', host.querySelector('.ghbar')!);
  const saved = vi.mocked(api.saveProject).mock.lastCall![0];
  expect(saved.gitSource?.assembly).toBe(path);
  expect(saved.parts[0]).toMatchObject({ cut: 1, subassemblyCut: 1 });
});

it('backfills the tracking README on automatic sync even without a cut change', async () => {
  const p = preparedProject();
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = { head: null };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_source, _head, assembly) => {
    remote = { head: 'published', assembly: structuredClone(assembly), needsReadme: false };
    return { head: 'published' };
  });
  await render(p);

  expect(api.productionWrite).toHaveBeenCalledTimes(1);
  const unchanged = structuredClone(remote.assembly);
  remote = { ...remote, head: 'legacy', needsReadme: true };
  await click('.team-button');
  await named('Sync now');
  expect(api.productionWrite).toHaveBeenCalledTimes(2);
  expect(vi.mocked(api.productionWrite).mock.calls[1].slice(1, 3)).toEqual(['legacy', unchanged]);
  await click('.team-button');
  await named('Sync now');
  expect(api.productionWrite).toHaveBeenCalledTimes(2);
});

it('respects an explicit opt-out before reconnecting and merges a concurrent cut while retrying a write', async () => {
  const p = preparedProject(),
    part = p.parts[0];
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  let remote: Awaited<ReturnType<Bridge['productionRead']>> = { head: null };
  api.productionRead = vi.fn(async () => structuredClone(remote));
  api.productionWrite = vi.fn<Bridge['productionWrite']>(async (_s, _h, a) => {
    if (remote.head === 'first') {
      remote.head = 'second';
      remote.assembly!.parts[0].cut++;
      remote.assembly!.events.push({
        id: 'other',
        name: part.name,
        partId: part.id,
        revision: part.revision,
        delta: 1,
        at: new Date().toISOString(),
      });
      return { conflict: true };
    }
    remote = { head: remote.head ? 'third' : 'first', assembly: structuredClone(a) };
    return { head: remote.head! };
  });
  optOut(p);
  await render(p);
  expect(api.productionWrite).not.toHaveBeenCalled();
  const button = host.querySelector('.ghbar .team-button')!;
  expect(button.getAttribute('aria-expanded')).toBe('false');
  await click('.team-button');
  expect(button.getAttribute('aria-expanded')).toBe('true');
  await click('[aria-label="Close Team sync"]');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(api.productionWrite).not.toHaveBeenCalled();
  await click('.team-button');
  await named('Sync cuts and STEP files');
  expect(remote.assembly?.parts[0].cut).toBe(1);
  await click('[data-page="tracker"]');
  await click('.part-data-row');
  const input = host.querySelector<HTMLInputElement>('.cut-counter input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '2');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  await click('.team-button');
  await named('Sync now');
  expect(remote.head).toBe('third');
  expect(remote.assembly?.parts[0].cut).toBe(3);
  expect(remote.assembly?.events).toHaveLength(2);
});

it('saves the current workspace before opening a project from a second launch', async () => {
  api.nextLaunch = vi.fn().mockResolvedValueOnce('project').mockResolvedValue(null);
  vi.mocked(api.openProject).mockResolvedValue(project('next'));
  await render(project('main'));
  expect(api.openProject).toHaveBeenCalledWith(true);
  expect([...entries.keys()]).toEqual(['main', 'next']);
});

it('accepts a signed-in SolidLocker handoff with the exact branch and path', async () => {
  const p = project('release'),
    s = p.gitSource!;
  const selection = { repository: s.repository, branch: s.branch, assembly: s.assembly };
  api.nextLaunch = vi.fn().mockResolvedValueOnce(selection).mockResolvedValue(null);
  api.githubUseExistingSignIn = vi.fn(async () => ({ login: 'team', signedIn: true, canPrepare: true }));
  api.githubPrepare = vi.fn(async () => p);
  await render();
  expect(api.githubPrepare).toHaveBeenCalledWith(selection);
  expect(host.querySelector('.github-dialog')).toBeNull();
  expect(host.querySelector('[data-testid="viewer"]')?.getAttribute('data-parts')).toBe('2');
});

it('confirms the loaded team setup under Google Sheets and keeps the linked dialog concise', async () => {
  const p = project();
  const spreadsheetId = 'a'.repeat(32);
  p.googleSheet = {
    spreadsheetId,
    title: 'Tracker',
    url: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit',
    partSheetId: 1,
    logSheetId: 2,
    keys: [],
  };
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  api.githubSignOut = vi.fn(async () => ({ signedIn: false, login: '', canPrepare: true }));
  vi.mocked(api.googlePrepareTeam).mockResolvedValue(true);
  api.googleSignIn = vi.fn();
  await render(p);
  await click('[data-page="settings"]');
  const message =
    'CutPilot has automatically loaded the team’s Google Sheets sign-in settings from GitHub because you’re a member of RU Airborne.';
  expect(host.querySelector('.accountcard + .team-setup-status')).toBeNull();
  expect(host.querySelector('.google-settings .sheets-account + .team-setup-status')?.textContent).toBe(
    message
  );
  expect(host.querySelector('.settingsbody > section:first-child + .google-settings h3')?.textContent).toBe(
    'Google Sheets'
  );
  expect(host.querySelector('.team-setup-status svg')).toBeNull();
  expect(api.googleSignIn).not.toHaveBeenCalled();
  await click('[data-page="tracker"]');
  await click('.team-button');
  const dialog = host.querySelector('dialog.team-dialog')!;
  expect(dialog.querySelector('.sheets-account + .team-setup-status')?.textContent).toBe(message);
  expect(dialog.querySelector('.team-setup-status svg')).toBeNull();
  expect(dialog.querySelector('.team-sheets .sync-actions')).toBeTruthy();
  expect(dialog.querySelector('.tracker-help')).toBeNull();
  await click('[aria-label="Close Team sync"]');
  await click('[data-page="settings"]');
  await click('.accountcard .accountaction button');
  expect(host.querySelector('.team-setup-status')).toBeNull();
});

it('ignores a delayed team setup confirmation after GitHub sign-out', async () => {
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  api.githubSignOut = vi.fn(async () => ({ signedIn: false, login: '', canPrepare: true }));
  let finish!: (loaded: boolean) => void;
  api.googlePrepareTeam = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  await render(project());
  await click('[data-page="settings"]');
  expect(host.querySelector('.team-setup-status')).toBeNull();
  await click('.accountcard .accountaction button');
  await act(async () => finish(true));
  expect(host.querySelector('.team-setup-status')).toBeNull();
});

it.each(['settings', 'tracker'])(
  'offers Google sign-in without JSON from %s after GitHub sign-in',
  async (page) => {
    vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
    api.googleConfigure = vi.fn();
    api.googleSignIn = vi
      .fn()
      .mockResolvedValue({ configured: true, signedIn: true, email: 'test@example.com' });
    await render(project());
    await click('[data-page="' + page + '"]');
    if (page === 'tracker') await click('.team-button');
    const setup = host.querySelector('.sheets-setup')!;
    expect(host.querySelector('.team-setup-status')).toBeNull();
    expect(setup.textContent).not.toContain('Choose client JSON');
    expect(setup.querySelector('.sheets-status')?.textContent).toBe(
      'Sign in with the Google account that can edit your spreadsheet.'
    );
    await named('Sign in with Google', setup);
    expect(api.googleSignIn).toHaveBeenCalledOnce();
    expect(api.googleConfigure).not.toHaveBeenCalled();
    expect(setup.textContent).toContain('test@example.com');
  }
);
it('retries placement mismatches with shared STEP and retains the linked Sheet on join', async () => {
  const { snapshot } = await import('./production');
  const p = preparedProject(),
    shared = structuredClone(p);
  const spreadsheetId = 'Z'.repeat(32);
  p.googleSheet = {
    spreadsheetId,
    title: 'Laser',
    url: 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit#gid=3',
    partSheetId: 3,
    logSheetId: 4,
    keys: [],
  };
  p.parts[0].instances![0].id = 'different-local-id';
  vi.mocked(api.githubStatus).mockResolvedValue({ signedIn: true, login: 'pilot', canPrepare: true });
  vi.mocked(api.googleStatus).mockResolvedValue({
    signedIn: true,
    email: 'user@example.com',
    configured: true,
  });
  api.githubPrepare = vi.fn().mockResolvedValue(shared);
  api.productionRead = vi
    .fn()
    .mockResolvedValue({ head: 'team', stepShared: true, assembly: snapshot(shared) });
  api.productionWrite = vi.fn().mockResolvedValue({ head: 'joined' });
  api.googleReport = vi.fn().mockResolvedValue({ spreadsheetId, url: p.googleSheet.url });
  optOut(p);
  await render(p);
  await click('.team-button');
  expect(host.querySelector('.sheet-name')?.textContent).toContain(p.googleSheet.title);
  await named('Sync cuts and STEP files');
  expect(api.githubPrepare).toHaveBeenCalledWith(expect.anything(), p.gitSource!.preparedCommit, true);
  expect(api.googleReport).toHaveBeenCalledWith(
    spreadsheetId,
    expect.objectContaining({ teamBase: expect.anything() }),
    'ensure'
  );
  expect(host.querySelector('.team-dialog')).toBeNull();
});
