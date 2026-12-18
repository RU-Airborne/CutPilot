// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { useGitHubSync } from './useGitHubSync';
import TeamTracking from './components/TeamTracking';
import { snapshot as production, type Remote } from './production';
vi.mock('./storage', () => ({ saveWorkspace: vi.fn(async () => {}) }));
import demo from './demo.json';
import type { Bridge, GitSnapshot, Project } from './types';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement,
  root: Root,
  current: Project,
  replace: React.Dispatch<React.SetStateAction<Project>>,
  sync: ReturnType<typeof useGitHubSync>;
const commit = 'a'.repeat(40);
function project(): Project {
  const p = structuredClone(demo) as Project;
  p.displayMeshVersion = 2;
  p.parts = p.parts.slice(0, 1);
  p.parts[0] = {
    ...p.parts[0],
    cut: 1,
    reviewed: true,
    revision: 'b'.repeat(64),
    git: {
      path: 'part.sldprt',
      key: 'part\nDefault',
      configuration: 'Default',
      files: ['part.sldprt'],
      fingerprint: 'b'.repeat(64),
      geometry: 'c'.repeat(64),
    },
  };
  p.parts[0].instances = [{ id: 'placement', assemblyPath: 'Assembly/part-1', mesh: p.parts[0].mesh }];
  p.gitSource = {
    repository: 'team/plane',
    branch: 'main',
    assembly: 'assembly.sldasm',
    commit,
    preparedCommit: commit,
    files: { 'assembly.sldasm': commit, 'part.sldprt': commit },
    assemblyFiles: ['assembly.sldasm', 'part.sldprt'],
    autoUpdate: true,
    checkedAt: '2026-12-01T12:00:00Z',
  };
  return p;
}
const snapshot = (p: Project): GitSnapshot => ({
  commit: p.gitSource!.commit,
  files: p.gitSource!.files,
  checkedAt: '2026-12-01T13:00:00Z',
});
function Harness({ canPrepare = true }: { canPrepare?: boolean }) {
  const [p, setP] = useState(project);
  current = p;
  replace = setP;
  sync = useGitHubSync(p, setP, true, { signedIn: true, login: 'pilot', canPrepare }, false);
  return null;
}
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.cutpilot;
  vi.useRealTimers();
});
it('automatically checks every minute and leaves offline cuts intact', async () => {
  const initial = project(),
    check = vi.fn().mockResolvedValue(snapshot(initial)),
    prepare = vi.fn();
  window.cutpilot = { githubCheck: check, githubPrepare: prepare } as unknown as Bridge;
  await act(async () => root.render(<Harness />));
  expect(check).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
  check.mockRejectedValue(new Error('Offline'));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(check).toHaveBeenCalledTimes(2);
  expect(current.parts[0].cut).toBe(1);
  expect(sync.error).toBe('Offline');
});
it('checks unchanged CAD without starting a conversion unless STEP preparation is requested', async () => {
  const p = project(),
    prepare = vi.fn().mockResolvedValue(p);
  window.cutpilot = {
    githubCheck: vi.fn().mockResolvedValue(snapshot(p)),
    githubPrepare: prepare,
  } as unknown as Bridge;
  await act(async () => root.render(<Harness />));
  await act(async () => sync.check());
  expect(prepare).not.toHaveBeenCalled();
  await act(async () => sync.prepareStep());
  expect(prepare).toHaveBeenCalledTimes(1);
});
it('invalidates before conversion and ignores an old result after the project changes', async () => {
  let finish!: (p: Project) => void;
  const initial = project(),
    changed = {
      ...snapshot(initial),
      commit: 'd'.repeat(40),
      files: { ...initial.gitSource!.files, 'part.sldprt': 'e'.repeat(40) },
    };
  window.cutpilot = {
    githubCheck: vi.fn().mockResolvedValue(changed),
    githubPrepare: vi.fn().mockImplementation(
      () =>
        new Promise<Project>((resolve) => {
          finish = resolve;
        })
    ),
  } as unknown as Bridge;
  await act(async () => root.render(<Harness />));
  expect(current.parts[0].cut).toBe(1);
  expect(current.parts[0].sourceStale).toBe(true);
  expect(sync.preparing).toBe(true);
  const other = project();
  other.importedAt = '2026-12-01T14:00:00Z';
  other.name = 'Other workspace';
  other.gitSource = undefined;
  other.parts[0].git = undefined;
  await act(async () => replace(other));
  const prepared = project();
  prepared.gitSource = { ...prepared.gitSource!, ...changed, preparedCommit: changed.commit };
  await act(async () => finish(prepared));
  expect(current.name).toBe('Other workspace');
  expect(current.parts[0].cut).toBe(1);
});
it('retains a conversion error and retries only on manual refresh or a newer commit', async () => {
  const initial = project(),
    changed = {
      ...snapshot(initial),
      commit: 'd'.repeat(40),
      files: { ...initial.gitSource!.files, 'part.sldprt': 'e'.repeat(40) },
    };
  const prepare = vi.fn().mockRejectedValue(new Error('Close the open CAD copy'));
  window.cutpilot = {
    githubCheck: vi.fn().mockResolvedValue(changed),
    githubPrepare: prepare,
  } as unknown as Bridge;
  await act(async () => root.render(<Harness />));
  expect(prepare).toHaveBeenCalledTimes(1);
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(sync.error).toBe('Close the open CAD copy');
  await act(async () => sync.check());
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(current.parts[0].cut).toBe(1);
});
it('refreshes an older display mesh once without invalidating unchanged cutting progress', async () => {
  const initial = project(),
    prepared = project(),
    prepare = vi.fn().mockResolvedValue(prepared);
  window.cutpilot = {
    githubCheck: vi.fn().mockResolvedValue(snapshot(initial)),
    githubPrepare: prepare,
  } as unknown as Bridge;
  await act(async () => root.render(<Harness />));
  const old = project();
  delete old.displayMeshVersion;
  await act(async () => replace(old));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(current.displayMeshVersion).toBe(2);
  expect(current.parts[0]).toMatchObject({ cut: 1, reviewed: true });
  expect(current.cutHistory).toHaveLength(0);
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(prepare).toHaveBeenCalledTimes(1);
});
it.each([true, false])('uses STEP uploaded later for the same commit (Windows %s)', async (canPrepare) => {
  const p = project();
  const changed = {
    ...snapshot(p),
    commit: 'e'.repeat(40),
    files: { ...p.gitSource!.files, 'part.sldprt': 'f'.repeat(40) },
  };
  const prepared = { ...p, gitSource: { ...p.gitSource!, ...changed, preparedCommit: changed.commit } };
  const prepare = vi.fn().mockResolvedValue(prepared);
  if (canPrepare) prepare.mockRejectedValueOnce(new Error('SolidWorks unavailable'));
  const read = vi.fn().mockResolvedValue({ head: 'old', stepOutdated: true });
  window.cutpilot = {
    githubCheck: vi.fn().mockResolvedValue(changed),
    productionRead: read,
    githubPrepare: prepare,
  } as unknown as Bridge;
  await act(async () => root.render(<Harness canPrepare={canPrepare} />));
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(prepare).toHaveBeenCalledTimes(canPrepare ? 1 : 0);
  if (!canPrepare) expect(sync.error).toContain('predates');
  read.mockResolvedValue({ head: 'new', stepShared: true });
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(current.gitSource!.preparedCommit).toBe(changed.commit);
  expect(sync.error).toBe('');
  await act(async () => vi.advanceTimersByTimeAsync(60000));
  expect(prepare).toHaveBeenCalledTimes(canPrepare ? 2 : 1);
});

function Connected({ initial, windows = true }: { initial: Project; windows?: boolean }) {
  const [p, setP] = useState(initial);
  current = p;
  sync = useGitHubSync(p, setP, true, { signedIn: true, login: 'pilot', canPrepare: windows }, false);
  return (
    <TeamTracking
      beforeSwitch={null}
      signedIn
      project={p}
      setProject={setP}
      prepareStep={windows ? sync.prepareStep : undefined}
      checkingCad={sync.checking}
      paused={sync.preparing}
      signIn={() => {}}
      sheets={{
        account: { signedIn: false, configured: false, email: '' },
        lastSync: '',
        sync: async () => true,
        flush: async () => p,
        syncError: '',
        syncing: false,
        teamSetupLoaded: false,
        onNotice: () => {},
        onAccount: () => {},
        run: async (_, work) => work(),
      }}
    />
  );
}

function connectedFixture() {
  const initial = project(),
    source = initial.gitSource!;
  initial.teamBase = production(initial);
  const pref = 'cutpilot.team.' + JSON.stringify([source.repository, source.branch, source.assembly, '']);
  localStorage.setItem(pref, 'on');
  let remote: Remote = { head: 'first', assembly: initial.teamBase, stepBytes: 0 };
  const prepare = vi.fn(async () => {
    remote = { ...remote, stepBytes: 100 };
    return project();
  });
  const check = vi.fn(async () => snapshot(initial));
  const read = vi.fn(async () => structuredClone(remote));
  const write = vi.fn<Bridge['productionWrite']>(async (_source, _head, assembly, _sheet, step) => {
    remote = { head: 'second', assembly, stepShared: step };
    return { head: 'second' };
  });
  window.cutpilot = {
    githubCheck: check,
    githubPrepare: prepare,
    productionRead: read,
    productionWrite: write,
  } as unknown as Bridge;
  return {
    initial,
    source,
    pref,
    prepare,
    check,
    read,
    write,
    replaceRemote: (r: Partial<Remote>) => {
      remote = { ...remote, ...r };
    },
  };
}
it('prepares a missing Windows STEP for current CAD and shares it once without a cut edit', async () => {
  const { initial, prepare, write } = connectedFixture();
  await act(async () => root.render(<Connected initial={initial} />));
  expect(prepare).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
  expect(write.mock.calls[0][4]).toBe(true);
  expect(write.mock.calls[0][2].parts[0].cut).toBe(1);
  await act(async () => vi.advanceTimersByTimeAsync(120000));
  expect(prepare).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
});
it('generates STEP for a changed part and syncs progress against the updated revision', async () => {
  const { initial, source, check, prepare, write, replaceRemote } = connectedFixture();
  replaceRemote({ stepShared: true });
  await act(async () => root.render(<Connected initial={initial} />));
  expect(prepare).not.toHaveBeenCalled();
  const changed = {
    ...snapshot(initial),
    commit: 'd'.repeat(40),
    files: { ...source.files, 'part.sldprt': 'e'.repeat(40) },
  };
  check.mockResolvedValue(changed);
  prepare.mockImplementation(async () => {
    const fresh = project();
    fresh.gitSource = { ...source, ...changed, preparedCommit: changed.commit };
    fresh.parts[0].revision = fresh.parts[0].git!.fingerprint = 'e'.repeat(64);
    replaceRemote({ stepShared: false, stepBytes: 200 });
    return fresh;
  });
  await act(async () => sync.check());
  expect(prepare).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
  const [git, , state, , step] = write.mock.calls[0];
  expect(step).toBe(true);
  expect(git).toMatchObject({ commit: changed.commit });
  expect(state.commit).toBe(changed.commit);
  expect(state.parts[0].cut).toBe(1);
});
it.each(['Mac', 'cuts only', 'disconnected', 'rebuild warnings', 'already shared'])(
  'skips unnecessary STEP generation (%s)',
  async (reason) => {
    const { initial, pref, prepare, write, replaceRemote } = connectedFixture();
    if (reason === 'cuts only') localStorage.setItem(pref + '.step', 'off');
    if (reason === 'disconnected') localStorage.setItem(pref, 'off');
    if (reason === 'rebuild warnings') initial.sourceWarnings = ['Rebuild incomplete'];
    if (reason === 'already shared') replaceRemote({ stepShared: true });
    await act(async () => root.render(<Connected initial={initial} windows={reason !== 'Mac'} />));
    await act(async () => vi.advanceTimersByTimeAsync(60000));
    expect(prepare).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  }
);
it('does not loop on a failed STEP conversion or upload stale geometry', async () => {
  const { initial, prepare, write } = connectedFixture();
  prepare.mockRejectedValue(new Error('SolidWorks unavailable'));
  await act(async () => root.render(<Connected initial={initial} />));
  await act(async () => vi.advanceTimersByTimeAsync(90000));
  expect(prepare).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});
