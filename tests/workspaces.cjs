const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Workspaces } = require('../electron/workspaces.cjs');
const project = (branch = 'main') => ({
  version: 1,
  name: 'Plane',
  source: 'team/plane',
  importedAt: '2026-12-02',
  parts: [{ id: 'rib', cut: 3 }],
  gitSource: { repository: 'team/plane', branch, assembly: 'Plane.SLDASM', configuration: 'Default' },
});
async function temporary(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cutpilot-workspaces-'));
  try {
    await fn(new Workspaces(dir));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
test('branch workspaces retain separate cuts and their own save destinations', () =>
  temporary(async (store) => {
    const first = await store.remember(project(), '/projects/main.cutpilot');
    const other = project('Prototype-1');
    other.parts[0].cut = 1;
    const second = await store.remember(other, '/projects/prototype.cutpilot');
    assert.notEqual(first.id, second.id);
    assert.equal((await store.open(first.id)).project.parts[0].cut, 3);
    assert.equal((await store.open(second.id)).filePath, '/projects/prototype.cutpilot');
    const updated = project();
    updated.parts[0].cut = 4;
    await store.remember(updated, undefined);
    assert.equal((await store.open(first.id)).filePath, '/projects/main.cutpilot');
    assert.equal((await store.open(first.id)).project.parts[0].cut, 4);
  }));
test('collects saved child counts without loading unrelated branches or exposing local paths', () =>
  temporary(async (store) => {
    const wing = project(),
      s = wing.gitSource;
    Object.assign(s, {
      assembly: 'Wing.SLDASM',
      files: { 'Wing.SLDASM': 'blob' },
      commit: 'head',
      preparedCommit: 'head',
    });
    Object.assign(wing.parts[0], {
      git: { geometry: 'geo', key: 'Rib' },
      quantity: 3,
      revision: 'r',
      included: true,
    });
    wing.googleSheet = { spreadsheetId: 'private-sheet' };
    wing.assemblyCopies = 2;
    await store.remember(wing, '/private/wing.cutpilot');
    const source = { ...project().gitSource, assemblyFiles: ['Plane.SLDASM', 'Wing.SLDASM'] };
    const results = await store.children(source);
    assert.equal(results[0].linkedSheet, true);
    assert.equal(results[0].assemblyCopies, 2);
    assert.equal(results[0].parts[0].cut, 3);
    assert.ok(!JSON.stringify(results).includes('private'));
    assert.deepEqual(await store.children({ ...source, branch: 'other' }), []);
    assert.deepEqual(await store.children({ ...source, repository: 'team/other' }), []);
  }));
test('reads a verified parent on the same branch and separates inherited cuts', () =>
  temporary(async (store) => {
    const plane = project(),
      s = plane.gitSource,
      path = 'Wing.SLDASM';
    Object.assign(s, {
      files: { [path]: 'wing', [s.assembly]: 'plane' },
      commit: 'head',
      preparedCommit: 'head',
      subassemblies: [{ name: 'Wing-1', configuration: 'Default', path }],
    });
    Object.assign(plane.parts[0], {
      git: { key: 'Rib', geometry: 'geo' },
      subassemblyCut: 1,
      instances: [{ assemblyPath: 'Wing-1/Rib-1' }],
    });
    await store.remember(plane, null);
    const child = { ...s, assembly: path, assemblyFiles: [path] };
    const [parent] = await store.children(child);
    assert.equal(parent.files[path], 'wing');
    assert.equal(parent.parts[0].subassemblyCut, 1);
    assert.deepEqual(parent.parts[0].containers, ['Wing-1']);
    assert.deepEqual(await store.children({ ...child, branch: 'other' }), []);
    assert.deepEqual(await store.children({ ...child, assembly: 'Tail.SLDASM' }), []);
  }));
test('forgetting an entry leaves the snapshot intact and prevents arbitrary paths', () =>
  temporary(async (store) => {
    const entry = await store.remember(project(), null);
    await store.forget(entry.id);
    assert.deepEqual(await store.list(), []);
    assert((await fs.readFile(path.join(store.directory, entry.id + '.json'), 'utf8')).includes('Plane'));
    await assert.rejects(store.open(entry.id), /Opened before/);
    await assert.rejects(store.open('../other'), /Opened before/);
  }));
