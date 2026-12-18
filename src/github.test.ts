import { snapshot as production, merge, receive } from './production';
import { describe, it, expect } from 'vitest';
import demo from './demo.json';
import type { Project, GitSnapshot, Part } from './types';
import { applyGitSnapshot, needsPreparation, reconcileGitProject } from './github';
import { ready, updatePart, validateProject } from './model';
import { applySheetSnapshot, setCutCount, sheetPartKey } from './sheets';
import { withSubassemblyCuts } from './subassemblies';
import { setAssemblyCopies, splitMaterial } from './quantities';
const h = (value: string, n = 40) => value.repeat(n);
function project(): Project {
  const p = structuredClone(demo) as Project;
  p.parts = p.parts.slice(0, 2);
  p.demo = false;
  p.gitSource = {
    repository: 'team/plane',
    branch: 'main',
    assembly: 'plane.sldasm',
    configuration: 'Default',
    autoUpdate: true,
    commit: h('a'),
    preparedCommit: h('a'),
    checkedAt: '2026-12-01T12:00:00Z',
    files: { 'plane.sldasm': h('a'), 'rib.sldprt': h('b'), 'brace.sldprt': h('c') },
    assemblyFiles: ['plane.sldasm', 'rib.sldprt', 'brace.sldprt'],
  };
  p.parts = p.parts.map((part, index) => ({
    ...part,
    id: `part-${index}`,
    cut: 2,
    quantity: 2,
    material: 'Balsa',
    reviewed: true,
    included: true,
    revision: h(index ? 'e' : 'd', 64),
    git: {
      key: (index ? 'brace' : 'rib') + '\nDefault',
      path: index ? 'brace.sldprt' : 'rib.sldprt',
      configuration: 'Default',
      files: [index ? 'brace.sldprt' : 'rib.sldprt'],
      fingerprint: h(index ? 'e' : 'd', 64),
      geometry: h(index ? 'f' : 'a', 64),
    },
    instances: [0, 1].map((i) => ({
      id: `${index}-${i}`,
      assemblyPath: `Plane/${index}/${i}`,
      mesh: part.mesh,
    })),
  }));
  return p;
}
function snapshot(p: Project, changes: Record<string, string> = {}): GitSnapshot {
  return { commit: h('f'), files: { ...p.gitSource!.files, ...changes }, checkedAt: '2026-12-01T13:00:00Z' };
}
function assemblyFixture() {
  const full = project(),
    wing = project(),
    path = 'Wing/Wing.SLDASM';
  const s = full.gitSource!;
  s.files[path] = h('7');
  s.assemblyFiles.push(path);
  s.subassemblies = [
    { path, configuration: 'Default', name: 'Wing-1' },
    { path, configuration: 'Default', name: 'Wing-2' },
  ];
  full.parts.forEach((p) => {
    p.cut = 0;
    p.instances!.forEach((i, j) => {
      i.assemblyPath = 'Wing-' + (j + 1) + '/Rib-1';
    });
  });
  wing.gitSource = { ...s, assembly: path, assemblyFiles: [path, 'rib.sldprt'], subassemblies: [] };
  wing.parts = wing.parts.slice(0, 1);
  return { full, wing, child: production(wing), path };
}
function mirroredFixture() {
  const { full, wing } = assemblyFixture();
  const s = full.gitSource!,
    path = 'Wing/MirrorWing.SLDASM',
    partPath = 'Mirrorrib.sldprt';
  s.files[path] = h('8');
  s.files[partPath] = h('9');
  s.assemblyFiles.push(path, partPath);
  s.subassemblies![1] = { path, name: 'MirrorWing-1', configuration: 'Default' };
  const original = full.parts[0];
  original.quantity = 1;
  original.instances = original.instances!.slice(0, 1);
  original.thickness = 3;
  original.grain = 'parallel';
  original.grainAngle = 15;
  original.profile = {
    width: 20,
    height: 10,
    tolerance: 0.01,
    loops: [
      [
        [0, 0],
        [20, 0],
        [17, 10],
        [0, 10],
      ],
      [
        [2, 2],
        [3, 2],
        [3, 4],
        [2, 4],
      ],
    ],
  };
  wing.parts = [structuredClone(original)];
  const child = production(setCutCount(setAssemblyCopies(wing, 2), original.id, 2, 'both'));
  const mirror = structuredClone(original);
  mirror.id = 'mirror';
  mirror.name = 'Mirror Rib';
  mirror.grainAngle = -15;
  mirror.git = {
    ...original.git!,
    key: 'Mirrorrib\nDefault',
    path: partPath,
    files: [partPath, original.git!.path],
    geometry: h('8', 64),
    fingerprint: h('7', 64),
  };
  mirror.revision = mirror.git.fingerprint;
  mirror.instances![0].assemblyPath = 'MirrorWing-1/MirrorRib-1';
  mirror.profile!.loops = original.profile.loops
    .map((loop) => loop.map(([x, y]): [number, number] => [x, 10 - y]).reverse())
    .reverse();
  full.parts = [mirror, original];
  return { full, mirror, child };
}
describe('Assembly copies and nested cuts', () => {
  it('fills the original before a separate mirrored file and retracts corrected cuts', () => {
    const { full, child } = mirroredFixture();
    const both = withSubassemblyCuts(full, [child, structuredClone(child)]);
    expect(both.parts.map((p) => [p.cut, p.subassemblyCut])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(withSubassemblyCuts(both, [child])).toBe(both);
    child.parts[0].cut = 1;
    const one = withSubassemblyCuts(both, [child]);
    expect(one.parts.map((p) => p.cut)).toEqual([0, 1]);
    child.parts[0].cut = 0;
    expect(withSubassemblyCuts(one, [child]).parts.map((p) => p.cut)).toEqual([0, 0]);
  });
  it('uses a saved Sheets tracker once even when GitHub has older counts or different CAD', () => {
    const { full, child } = mirroredFixture();
    const local = { ...child, linkedSheet: true };
    const team = structuredClone(child);
    team.parts[0].cut = 0;
    for (const sources of [
      [local, team],
      [team, local],
    ]) {
      const credited = withSubassemblyCuts(full, sources);
      expect(credited.parts.map((p) => p.cut)).toEqual([1, 1]);
      expect(withSubassemblyCuts(credited, sources)).toBe(credited);
    }
    team.files[team.assembly] = h('f');
    expect(withSubassemblyCuts(full, [child, team]).parts.map((p) => p.cut)).toEqual([1, 1]);
    local.parts[0].cut = 0;
    team.files[team.assembly] = child.files[child.assembly];
    team.parts[0].cut = 2;
    expect(withSubassemblyCuts(full, [local, team])).toBe(full);
  });
  it('requires a CAD link, matching stock, grain, configuration and reflected slots', () => {
    for (const change of [
      (p: Part) => {
        p.git!.files = [p.git!.path];
      },
      (p: Part) => {
        p.git!.configuration = 'Other';
      },
      (p: Part) => {
        p.material = 'Plywood';
      },
      (p: Part) => {
        p.grainAngle = 15;
      },
      (p: Part) => {
        p.profile!.loops[0][0][1] += 0.001;
      },
      (p: Part) => {
        p.profile!.cutLines = [
          [
            [1, 2],
            [3, 4],
          ],
        ];
      },
    ]) {
      const { full, child, mirror } = mirroredFixture();
      change(mirror);
      expect(withSubassemblyCuts(full, [child]).parts.map((p) => p.cut)).toEqual([0, 1]);
    }
  });
  it('never spends a spare, inherited cut or already allocated copy on a mirror', () => {
    const { full, child, mirror } = mirroredFixture();
    const counts = () => withSubassemblyCuts(full, [child]).parts.map((p) => p.cut);
    child.assemblyCopies = 1;
    expect(counts()).toEqual([0, 1]);
    child.assemblyCopies = 2;
    child.parts[0].subassemblyCut = 1;
    expect(counts()).toEqual([0, 1]);
    child.parts[0].subassemblyCut = 0;
    mirror.cut = 1;
    expect(counts()).toEqual([1, 1]);
    mirror.cut = 0;
    mirror.quantity = 2;
    mirror.instances!.push({
      ...mirror.instances![0],
      id: 'extra',
      assemblyPath: 'MirrorWing-1/MirrorRib-2',
    });
    child.parts[0].cut = 3;
    expect(counts()).toEqual([1, 1]);
  });
  it('counts both sides without duplicating child data, placements or cuts', () => {
    const { full, child } = assemblyFixture();
    const one = withSubassemblyCuts(full, [child, structuredClone(child)]);
    expect(one.parts.map((p) => p.cut)).toEqual([2, 0]);
    expect(withSubassemblyCuts(one, [child])).toBe(one);
    const doubled = setAssemblyCopies(one, 2);
    expect(doubled.parts[0]).toMatchObject({ quantity: 4, cut: 2, subassemblyCut: 2 });
    expect(doubled.parts[0].instances).toHaveLength(2);
    const shared = receive(full, production(doubled));
    expect(shared.assemblyCopies).toBe(2);
    expect(shared.parts[0].cut).toBe(2);
    expect(setAssemblyCopies(shared, 1).parts[0].quantity).toBe(2);
    const direct = setCutCount(doubled, doubled.parts[0].id, 3, 'direct');
    child.parts[0].cut = 1;
    expect(withSubassemblyCuts(direct, [child]).parts[0]).toMatchObject({ cut: 2, subassemblyCut: 1 });
  });
  it('only credits matching native occurrences with matching stock and configuration', () => {
    const { full, child, path } = assemblyFixture();
    for (const other of [
      { ...child, branch: 'other' },
      { ...child, configuration: 'other' },
      { ...child, files: { [path]: h('5') } },
    ])
      expect(withSubassemblyCuts(full, [other])).toBe(full);
    for (const change of [
      { revision: 'other' },
      { key: 'other' },
      { geometry: 'other' },
      { material: 'Other' },
      { stockThickness: 97 },
      { included: false },
    ]) {
      const other = { ...child, parts: [{ ...child.parts[0], ...change }] };
      expect(withSubassemblyCuts(full, [other])).toBe(full);
    }
    full.parts[0].instances![0].assemblyPath = 'Other/Rib-1';
    expect(withSubassemblyCuts(full, [child]).parts[0].cut).toBe(1);
    full.gitSource!.subassemblies = undefined;
    expect(withSubassemblyCuts(full, [child]).parts[0].cut).toBe(1);
  });
  it('credits cuts in both directions without echoing inherited work or spares', () => {
    const { full, wing } = assemblyFixture();
    wing.parts[0].cut = 0;
    full.parts[0].cut = 1;
    const opened = withSubassemblyCuts(wing, [production(full)]);
    expect(opened.parts[0]).toMatchObject({ cut: 1, subassemblyCut: 1 });
    expect(withSubassemblyCuts(full, [production(opened)])).toBe(full);
    const edited = setCutCount(opened, opened.parts[0].id, 2, 'wing-cut');
    const combined = withSubassemblyCuts(full, [production(edited)]);
    expect(combined.parts[0]).toMatchObject({ cut: 2, subassemblyCut: 1 });
    expect(withSubassemblyCuts(edited, [production(combined)])).toBe(edited);
    expect(withSubassemblyCuts(combined, [production(edited)])).toBe(combined);
    full.parts[0].cut = 0;
    expect(withSubassemblyCuts(edited, [production(full)]).parts[0].cut).toBe(1);
    full.parts[0].spare = 2;
    full.parts[0].cut = 4;
    expect(withSubassemblyCuts(wing, [production(full)]).parts[0].cut).toBe(2);
  });
  it('requires a verified parent reference and does not assign ambiguous partial cuts to two siblings', () => {
    const { full, wing, path } = assemblyFixture(),
      s = full.gitSource!;
    wing.parts[0].cut = 0;
    full.parts[0].cut = 1;
    const parent = production(full);
    for (const other of [
      { ...parent, branch: 'other' },
      { ...parent, files: { ...parent.files, [path]: h('0') } },
      { ...parent, files: { ...parent.files, [s.assembly]: h('0') } },
      { ...parent, subassemblies: undefined },
      { ...parent, subassemblies: s.subassemblies!.map((a) => ({ ...a, configuration: 'Other' })) },
    ]) {
      expect(withSubassemblyCuts(wing, [other])).toBe(wing);
    }
    full.parts[0].instances![1].assemblyPath = 'Tail-1/Rib-1';
    expect(withSubassemblyCuts(wing, [production(full)])).toBe(wing);
    full.parts[0].cut = 2;
    expect(withSubassemblyCuts(wing, [production(full)]).parts[0].cut).toBe(1);
    const both = setAssemblyCopies(full, 2);
    expect(withSubassemblyCuts(wing, [production(both)])).toBe(wing);
    both.parts[0].cut = 4;
    expect(withSubassemblyCuts(wing, [production(both)]).parts[0].cut).toBe(2);
  });
  it('combines direct cuts across nested assemblies once, even with a stale intermediate total', () => {
    const { full, wing } = assemblyFixture(),
      path = 'Tip.SLDASM',
      s = full.gitSource!;
    s.files[path] = h('8');
    s.assemblyFiles.push(path);
    s.subassemblies!.push({ name: 'Wing-1/Tip-1', configuration: 'Default', path });
    full.parts[0].instances![0].assemblyPath = 'Wing-1/Tip-1/Rib-1';
    const tip = structuredClone(wing);
    tip.gitSource!.assembly = path;
    tip.parts[0].cut = 1;
    wing.parts[0].subassemblyCut = 2;
    const fresh = withSubassemblyCuts(full, [production(wing), production(tip)]);
    expect(fresh.parts[0].cut).toBe(1);
    wing.parts[0].subassemblyCut = 1;
    expect(withSubassemblyCuts(full, [production(wing), production(tip)]).parts[0].cut).toBe(2);
  });
  it('preserves the multiplier through CAD refresh and splits', () => {
    const { full } = assemblyFixture();
    const both = setAssemblyCopies(full, 2);
    const fresh = structuredClone(full);
    fresh.parts[0].instances!.push({ ...fresh.parts[0].instances![0], id: 'third' });
    const updated = reconcileGitProject(both, fresh);
    expect(updated.parts[0].quantity).toBe(6);
    const split = splitMaterial(updated, updated.parts[0].id, ['third'], 'Plywood', 'new');
    expect(split.parts.slice(0, 2).map((p) => p.quantity)).toEqual([4, 2]);
  });
});
describe('GitHub revision tracking', () => {
  it('unrelated commits preserve cuts, readiness and geometry without reconversion', () => {
    const p = project(),
      q = applyGitSnapshot(p, snapshot(p, { 'unrelated.sldprt': h('e') }));
    expect(q.parts).toEqual(p.parts);
    expect(q.gitSource!.preparedCommit).toBe(h('f'));
    expect(needsPreparation(q)).toBe(false);
  });
  it('retains observed branch heads without CAD changes for offline history and deduplicates repeat checks', () => {
    const p = project(),
      first = {
        sha: p.gitSource!.commit,
        message: 'Initial team notes',
        author: 'Team',
        date: p.gitSource!.checkedAt,
      };
    p.gitSource!.head = first;
    const latest = {
      ...snapshot(p),
      head: { ...first, sha: h('f'), message: 'Update assembly instructions' },
    };
    const saved = applyGitSnapshot(applyGitSnapshot(p, latest), latest);
    expect(saved.recordedCommits).toEqual([first, latest.head]);
    expect(saved.cutHistory ?? []).toEqual([]);
  });
  it('changed native files invalidate readiness but retain the loaded revision and count', () => {
    const p = project(),
      change = snapshot(p, { 'rib.sldprt': h('e') }),
      q = applyGitSnapshot(p, change);
    expect(q.parts[0].cut).toBe(2);
    expect(q.parts[0].reviewed).toBe(false);
    expect(q.parts[0].sourceStale).toBe(true);
    expect(q.parts[1]).toEqual(p.parts[1]);
    expect(q.parts[0].revision).toBe(p.parts[0].revision);
    expect(needsPreparation(q)).toBe(true);
    expect(applyGitSnapshot(q, change).parts).toEqual(q.parts);
    expect(validateProject(q)).toBe(q);
  });
  it('dependencies invalidate derived parts; changing the assembly alone refreshes placements and keeps cuts', () => {
    const p = project();
    p.parts[1].git!.files.push('rib.sldprt');
    const q = applyGitSnapshot(p, snapshot(p, { 'rib.sldprt': h('e') }));
    expect(q.parts.every((p) => p.sourceStale)).toBe(true);
    const r = applyGitSnapshot(project(), snapshot(project(), { 'plane.sldasm': h('e') }));
    expect(r.parts.map((p) => p.cut)).toEqual([2, 2]);
    expect(needsPreparation(r)).toBe(true);
  });
  it('syncs corrections to loaded CAD and carries the corrected count when the new outline matches', () => {
    const p = project(),
      old = p.parts[0],
      q = applyGitSnapshot(p, snapshot(p, { 'rib.sldprt': h('e') }));
    expect(ready(updatePart(q.parts[0], { reviewed: true }))).toBe(false);
    const link = {
      spreadsheetId: 'a'.repeat(30),
      title: 'Tracker',
      url: 'https://docs.google.com/',
      partSheetId: 1,
      logSheetId: 2,
      keys: [sheetPartKey(old.id, old.revision)],
    };
    const corrected = setCutCount({ ...q, googleSheet: link }, old.id, 1);
    expect(corrected.pendingCuts?.[0]).toMatchObject({ delta: -1, revision: old.revision });
    const synced = applySheetSnapshot(
      corrected,
      {
        link,
        rows: [{ name: old.name, partId: old.id, revision: old.revision, cut: 2, reviewed: true }],
        acknowledged: [],
        syncedAt: '2026-12-01T13:00:00Z',
      },
      true
    );
    expect(synced.parts[0]).toMatchObject({ cut: 1, reviewed: false });
    const fresh = project();
    fresh.gitSource = { ...q.gitSource!, preparedCommit: h('f') };
    fresh.parts[0].git!.fingerprint = fresh.parts[0].revision = h('b', 64);
    const result = reconcileGitProject(synced, fresh);
    expect(result.parts[0]).toMatchObject({ cut: 1, reviewed: false, cadUpdated: true });
    expect(result.cutHistory?.[0].cut).toBe(1);
  });
  it('recovers pending counts from older workspaces', () => {
    const p = project(),
      part = p.parts[0];
    p.cutHistory = [
      {
        id: 'saved',
        partId: part.id,
        name: part.name,
        revision: part.revision,
        cut: 4,
        required: 4,
        spare: 0,
        material: part.material,
        at: p.gitSource!.checkedAt,
        reason: 'updated',
      },
    ];
    Object.assign(part, { sourceStale: true, revision: 'pending:' + h('e'), cut: 0 });
    expect(validateProject(p).parts[0]).toMatchObject({ revision: part.git!.fingerprint, cut: 4 });
  });
  it('retains concurrent edits, unaffected cuts and material allocations while refreshing geometry', () => {
    let p = project();
    p = splitMaterial(p, 'part-0', ['0-1'], 'Plywood', 'split');
    p.parts[0].cut = 1;
    const changed = applyGitSnapshot(p, snapshot(p, { 'rib.sldprt': h('e') }));
    changed.parts.find((p) => p.id === 'part-1')!.cut = 5;
    const fresh = project();
    fresh.gitSource = { ...changed.gitSource!, preparedCommit: h('f') };
    fresh.parts[0].git = { ...fresh.parts[0].git!, fingerprint: h('b', 64), geometry: h('c', 64) };
    fresh.parts[0].revision = h('b', 64);
    fresh.parts[0].instances = fresh.parts[0].instances!.map((i) => ({ ...i, id: i.id + 'new' }));
    fresh.parts[0].profile!.loops[0][0][0] += 0.5;
    const result = reconcileGitProject(changed, fresh);
    expect(result.parts[0].previousCut?.cut).toBe(1);
    expect(
      result.parts.filter((p) => p.git?.path === 'rib.sldprt').map((p) => [p.material, p.quantity, p.cut])
    ).toEqual([
      ['Balsa', 1, 0],
      ['Plywood', 1, 0],
    ]);
    expect(result.parts.find((p) => p.id === 'part-1')?.cut).toBe(5);
    expect(result.cutHistory).toHaveLength(2);
    expect(needsPreparation(result)).toBe(false);
    expect(validateProject(result)).toBe(result);
  });
  it('keeps the last usable part and its count when a partial refresh omits it', () => {
    const p = project(),
      changed = applyGitSnapshot(p, snapshot(p, { 'rib.sldprt': h('e') }));
    const fresh = project();
    fresh.gitSource = { ...changed.gitSource!, preparedCommit: h('f') };
    fresh.partialImport = true;
    fresh.sourceWarnings = ['Rib failed'];
    fresh.parts.shift();
    const result = reconcileGitProject(changed, fresh);
    expect(result.parts.find((p) => p.id === 'part-0')).toMatchObject({
      sourceStale: true,
      reviewed: false,
      cut: 2,
    });
    expect(result.parts.find((p) => p.id === 'part-1')).toMatchObject({ reviewed: true, cut: 2 });
    expect(validateProject(result)).toBe(result);
  });
  it('keeps count when a branch only moves an unchanged part and archives removed parts', () => {
    const p = project(),
      changed = applyGitSnapshot(p, snapshot(p, { 'plane.sldasm': h('e') }));
    expect(setCutCount(changed, 'part-0', 10).parts[0].cut).toBe(10);
    const fresh = project();
    fresh.gitSource = { ...changed.gitSource!, preparedCommit: h('f') };
    fresh.parts = fresh.parts.slice(0, 1);
    fresh.parts[0].instances![0].mesh = { vertices: [0, 0, 0], indices: [] };
    const result = reconcileGitProject(changed, fresh);
    expect(result.parts[0].cut).toBe(2);
    expect(result.cutHistory?.[0]).toMatchObject({ partId: 'part-1', cut: 2, reason: 'removed' });
  });
  it('keeps progress when an unchanged single-body file exports an equivalent profile with a new ordering', () => {
    const p = project(),
      changed = applyGitSnapshot(p, snapshot(p, { 'plane.sldasm': h('e') })),
      fresh = project();
    fresh.gitSource = { ...changed.gitSource!, preparedCommit: h('f') };
    fresh.parts[0].git!.geometry = h('b', 64);
    expect(reconcileGitProject(changed, fresh).parts[0].cut).toBe(2);
  });
  it('rejects delayed preparation from a different branch or commit', () => {
    const p = project(),
      fresh = project();
    fresh.gitSource!.branch = 'other';
    expect(reconcileGitProject(p, fresh)).toBe(p);
    fresh.gitSource!.branch = 'main';
    fresh.gitSource!.commit = h('f');
    expect(reconcileGitProject(p, fresh)).toBe(p);
  });
  it('keeps missing assembly geometry unavailable and its history intact', () => {
    const p = project(),
      s = snapshot(p);
    delete s.files['plane.sldasm'];
    const q = applyGitSnapshot(p, s);
    expect(q.parts.every((p) => p.sourceStale)).toBe(true);
    expect(q.parts.map((p) => p.cut)).toEqual([2, 2]);
  });
  it('marks every material allocation updated, including an excluded split, until each is reviewed', () => {
    let p = splitMaterial(project(), 'part-0', ['0-1'], 'Plywood', 'split');
    p.parts.find((p) => p.id === 'split')!.included = false;
    // A dependency discovered on one allocation applies to the whole native definition.
    p.parts[0].git = { ...p.parts[0].git!, files: ['rib.sldprt', 'layout.sldprt'] };
    p.gitSource!.files['layout.sldprt'] = h('a');
    const changed = applyGitSnapshot(p, snapshot(p, { 'layout.sldprt': h('e') }));
    expect(
      changed.parts
        .filter((p) => p.git?.path === 'rib.sldprt')
        .every((p) => p.sourceStale && p.cadUpdated && !p.reviewed)
    ).toBe(true);
    expect(changed.parts.find((p) => p.id === 'part-1')).toEqual(p.parts.find((p) => p.id === 'part-1'));
    const fresh = project();
    fresh.gitSource = { ...changed.gitSource!, preparedCommit: h('f') };
    fresh.parts[0].git = {
      ...fresh.parts[0].git!,
      fingerprint: h('c', 64),
      files: ['rib.sldprt', 'layout.sldprt'],
    };
    fresh.parts[0].revision = h('c', 64);
    const next = reconcileGitProject(changed, fresh),
      groups = next.parts.filter((p) => p.git?.path === 'rib.sldprt');
    expect(groups).toHaveLength(2);
    expect(groups.every((p) => p.cadUpdated && !p.sourceStale && !p.reviewed)).toBe(true);
    expect(updatePart(groups[0], { reviewed: true }).cadUpdated).toBe(false);
    expect(groups[1].cadUpdated).toBe(true);
    expect(validateProject(JSON.parse(JSON.stringify(next)))).toBeTruthy();
  });
  it('keeps unchanged split cuts when an assembly refresh changes STEP contour ordering', () => {
    const p = splitMaterial(project(), 'part-0', ['0-1'], 'Plywood', 'split');
    p.parts[1].cut = 1;
    p.parts[1].reviewed = true;
    const changed = applyGitSnapshot(p, snapshot(p, { 'plane.sldasm': h('e') })),
      fresh = project();
    fresh.gitSource = { ...changed.gitSource!, preparedCommit: h('f') };
    fresh.parts[0].git!.geometry = h('b', 64);
    fresh.parts[0].instances = fresh.parts[0].instances!.map((i) => ({ ...i, id: i.id + 'reordered' }));
    const result = reconcileGitProject(changed, fresh);
    expect(
      result.parts
        .filter((p) => p.git?.path === 'rib.sldprt')
        .map((p) => [p.id, p.cut, p.reviewed, !!p.cadUpdated])
    ).toEqual([
      ['part-0', 2, true, false],
      ['split', 1, true, false],
    ]);
  });
});

it('carries the label and corrected cuts to a new shared row after a winding change', () => {
  const p = project(),
    fresh = project();
  p.googleSheet = {
    spreadsheetId: 'a'.repeat(30),
    title: 'Tracker',
    url: 'https://docs.google.com/',
    partSheetId: 1,
    logSheetId: 2,
    keys: [],
  };
  p.parts[0] = updatePart(p.parts[0], { name: 'HT Rib 04' });
  fresh.parts[0].profile!.loops[0].reverse();
  fresh.parts[0].git!.fingerprint = fresh.parts[0].revision = h('8', 64);
  fresh.parts[0].id = 'new-native-id';
  const next = reconcileGitProject(p, fresh);
  expect(next.pendingPartUpdates).toHaveLength(1);
  expect(next.pendingPartUpdates![0]).toMatchObject({
    part: { name: 'HT Rib 04', cut: 2, id: 'new-native-id' },
    allowCreate: true,
    publishReview: false,
  });
  expect(next.pendingPartUpdates![0].nameId).toBeUndefined();
  expect(next.cutHistory![0].successorId).toBe('new-native-id');
  expect(validateProject(next)).toBe(next);
});

it('requires comparison when thickness changes and keeps it through another refresh', () => {
  const p = project(),
    fresh = project();
  fresh.parts[0].thickness = 7;
  const next = reconcileGitProject(p, fresh);
  expect(next.parts[0]).toMatchObject({ cut: 0, previousCut: { cut: 2 }, reviewed: false });
  fresh.parts[0].thickness = 8;
  expect(reconcileGitProject(next, fresh).parts[0].previousCut).toEqual(next.parts[0].previousCut);
});
describe('shared manufacturing state', () => {
  it('keeps cut PDFs, profile geometry and local file paths out of the shared progress document', () => {
    const p = project();
    p.parts[0].pdfUrl = 'file:///private/example.pdf';
    p.source = '/private/project.step';
    p.parts[0].cadUrl = 'file:///private/cad.sldasm';
    const data = JSON.stringify(production(p));
    expect(data).not.toMatch(/private|pdfUrl|cadUrl|vertices|loops|\.pdf/i);
    expect(production(p).parts[0].cut).toBe(2);
  });
  it('selects the verified team outline per part and keeps it on CAD refresh', () => {
    const local = project();
    for (const p of local.parts) {
      p.profileOptions = {
        side: { ...p.profile!, method: 'side-view' },
        larger: { ...p.profile!, method: 'larger-face' },
        smaller: { ...p.profile!, method: 'smaller-face' },
      };
      p.profile = p.profileOptions.larger;
    }
    const shared = production(local);
    shared.parts[0].mode = 'side';
    shared.parts[1].mode = 'smaller';
    const joined = receive(local, shared);
    expect(joined.parts[0].profile).toBe(local.parts[0].profileOptions!.side);
    expect(joined.parts[1].profile).toBe(local.parts[1].profileOptions!.smaller);
    expect(joined.parts[0].issue).toContain('side view');
    expect(joined.parts[0].reviewed).toBe(true);
    expect(local.parts[0].profile!.method).toBe('larger-face');
    expect(production(joined)).toEqual(shared);
    const refreshed = reconcileGitProject(joined, structuredClone(local));
    expect(refreshed.parts.map((p) => p.profile?.method)).toEqual(['side-view', 'smaller-face']);
    expect(refreshed.parts.map((p) => p.cut)).toEqual([2, 2]);
    shared.parts[0].mode = 'constructor';
    expect(() => receive(local, shared)).toThrow('Invalid team profile');
    shared.parts[0].mode = '';
    expect(() => receive(local, shared)).toThrow('tapered profiles');
  });
  it('combines independent fields and concurrent cuts without replaying an acknowledged event', () => {
    const p = project(),
      base = production(p);
    const a = setCutCount(p, 'part-0', 3, 'local'),
      b = setCutCount(structuredClone(p), 'part-0', 5, 'other');
    a.parts[0].name = 'Engrave me';
    b.parts[0].notes = 'Check grain';
    const remote = production(b),
      both = merge(base, production(a), remote);
    expect(both.parts[0]).toMatchObject({ name: 'Engrave me', notes: 'Check grain', cut: 6 });
    expect(merge(base, production(a), both).parts[0].cut).toBe(6);
    const joined = receive(p, JSON.parse(JSON.stringify(both)));
    expect(joined.parts[0].cut).toBe(6);
    expect(joined.cutEvents).toHaveLength(2);
    expect(JSON.stringify(production(joined))).toBe(JSON.stringify(both));
  });
  it('restores split stock from verified placements and refuses mismatched branches or geometry', () => {
    const p = project(),
      split = splitMaterial(p, 'part-0', ['0-1'], 'Plywood', 'split-id');
    const shared = production(split);
    expect(JSON.stringify(shared)).not.toMatch(/vertices|loops|mesh|googleSheet|cadUrl/);
    expect(receive(p, shared).parts.map((q) => [q.material, q.cut, q.quantity])).toEqual([
      ['Balsa', 2, 1],
      ['Plywood', 0, 1],
      ['Balsa', 2, 2],
    ]);
    expect(() => receive(p, { ...shared, branch: 'wrong' })).toThrow();
    shared.parts[0].revision = 'wrong';
    expect(() => receive(p, shared)).toThrow();
  });
  it('stops conflicting names and never approves a concurrent stock change', () => {
    const p = project();
    p.parts[0].reviewed = false;
    const base = production(p),
      a = production(p),
      b = production(p);
    a.parts[0].reviewed = true;
    b.parts[0].material = 'Other';
    expect(merge(base, a, b).parts[0].reviewed).toBe(false);
    a.parts[0].name = 'A';
    b.parts[0].name = 'B';
    expect(() => merge(base, a, b)).toThrow(/Both copies/);
  });
});
