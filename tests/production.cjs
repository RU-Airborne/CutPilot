const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Production } = require('../electron/production.cjs');
const { GitHub } = require('../electron/github.cjs');
const { GoogleSheets } = require('../electron/google-sheets.cjs');
const { argument, openSelection } = require('../electron/solidlocker.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const source = { repository: 'Team/Plane', branch: 'design/one', assembly: 'Wings/Rib.SLDASM' };
const sha = (n) => n.toString(16).padStart(40, '0');
const row = { branch: source.branch, assembly: source.assembly, commit: sha(1), parts: [{ name: 'Rib' }] };
test('returns related team trackers only on the same branch in either direction', async () => {
  const parent = {
    ...row,
    assembly: 'Plane.SLDASM',
    subassemblies: [{ path: source.assembly, name: 'Wing-1', configuration: 'Default' }],
  };
  const client = new Production({ directory: 'unused' });
  client.load = async () => ({
    head: sha(1),
    data: { assemblies: [row, parent, { ...parent, branch: 'other' }, { ...row, assembly: 'Other.SLDASM' }] },
  });
  assert.deepEqual((await client.read(source)).children, [parent]);
  assert.deepEqual(
    (await client.read({ ...source, assembly: parent.assembly, assemblyFiles: [source.assembly] })).children,
    [row]
  );
});
test('orphan tracking branch preserves other assemblies and retries a competing non-fast-forward', async () => {
  let head = null,
    serial = 5,
    tree,
    commit,
    race = false;
  const commits = new Map(),
    trees = new Map(),
    writes = [];
  const fetch = async (url, options) => {
    const route = url.slice('https://api.github.com/repos/team/plane/'.length);
    const body = options.body && JSON.parse(options.body);
    if (body) writes.push(route);
    switch (route) {
      case 'git/ref/heads/cutpilot-data':
        return head ? Response.json({ object: { sha: head } }) : new Response(null, { status: 404 });
      case 'branches/Prototype-2':
      case 'branches/design%2Fone':
        return Response.json({ commit: { sha: sha(1) } });
      case 'git/commits/' + head:
        return Response.json({ tree: { sha: commits.get(head).tree } });
      case 'contents/production.json?ref=' + head:
        return new Response(trees.get(commits.get(head).tree));
      case 'contents?ref=' + head:
        return Response.json([{ name: 'production.json' }, { name: 'README.md' }]);
      case 'git/trees':
        assert.equal(body.tree[0].path, 'production.json');
        if (!head) {
          assert.equal(body.tree[1].path, 'README.md');
          assert.match(body.tree[1].content, /^# CutPilot Data/);
          assert.match(body.tree[1].content, /\[!WARNING\]/);
          assert.match(body.tree[1].content, /github.com\/RU-Airborne\/SolidLocker/);
        } else assert.equal(body.tree.length, 1);
        assert.equal(body.base_tree, commits.get(head)?.tree);
        tree = sha(serial++);
        trees.set(tree, body.tree[0].content);
        return Response.json({ sha: tree });
      case 'git/commits':
        assert.deepEqual(body.parents, head ? [head] : []);
        commit = sha(serial++);
        commits.set(commit, body);
        return Response.json({ sha: commit });
      case 'git/refs':
        assert.equal(body.ref, 'refs/heads/cutpilot-data');
        assert.equal(head, null);
        head = body.sha;
        return Response.json({});
      case 'git/refs/heads/cutpilot-data':
        assert.equal(body.force, false);
        if (race) {
          race = false;
          const old = head;
          head = sha(serial++);
          commits.set(head, commits.get(old));
          return new Response(null, { status: 422 });
        }
        head = body.sha;
        return Response.json({});
      default:
        throw new Error(route);
    }
  };
  const client = () => new Production(new GitHub({ token: async () => 'test' }, 'unused', { fetch }));
  const a = client(),
    b = client();
  assert.equal((await a.read(source)).head, null);
  const first = await a.write(source, null, row, 'a'.repeat(30));
  assert.equal(
    commits.get(first.head).message,
    '[via CutPilot] Update cutting progress for ' + source.assembly
  );
  const second = { ...source, assembly: 'Tail.sldasm' };
  assert.equal((await b.read(second)).assembly, undefined);
  race = true;
  assert.deepEqual(await b.write(second, first.head, { ...row, assembly: second.assembly }), {
    conflict: true,
  });
  await b.write(second, (await b.read(second)).head, { ...row, assembly: second.assembly });
  assert.equal(commits.get(head).message, '[via CutPilot] Update cutting progress for ' + second.assembly);
  assert.deepEqual((await a.read(source)).assembly, row);
  assert.equal((await a.read(second)).spreadsheetId, 'a'.repeat(30));
  const prototype = { ...source, branch: 'Prototype-2' };
  assert.equal((await b.read(prototype)).assembly, undefined);
  const newer = { ...row, branch: prototype.branch, parts: [{ name: 'Rib', cut: 3 }] };
  await b.write(prototype, head, newer, 'b'.repeat(30));
  assert.equal((await a.read(prototype)).spreadsheetId, 'a'.repeat(30));
  assert.deepEqual((await a.read(source)).assembly, row);
  assert.deepEqual((await a.read(prototype)).assembly, newer);
  const count = writes.length;
  assert.deepEqual(await a.write(source, first.head, row), { conflict: true });
  await assert.rejects(a.write(source, head, { ...row, commit: sha(2) }), /CAD/);
  assert.equal(writes.length, count);

  const original = 'a'.repeat(30),
    replacement = 'b'.repeat(30);
  race = true;
  await b.setSheet(second, original, replacement);
  assert.equal((await a.read(prototype)).spreadsheetId, replacement);
  await assert.rejects(a.setSheet(source, original, null), /teammate changed/);
  await assert.rejects(a.setSheet(source, replacement, 'https://not-a-sheet'), /Invalid spreadsheet ID/);
  await a.setSheet(prototype, replacement, null);
  assert.equal((await b.read(second)).spreadsheetId, undefined);
  assert.equal((await b.read(second)).spreadsheetUnlinked, true);
  await b.write(source, head, { ...row, updatedAt: 'later' }, original);
  assert.equal((await a.read(source)).spreadsheetId, undefined);
  await b.setSheet(second, null, replacement);
  assert.equal((await a.read(source)).spreadsheetId, replacement);
  assert.deepEqual((await a.read(prototype)).assembly, newer);
  assert.deepEqual((await a.read(source)).assembly, { ...row, updatedAt: 'later' });
});

test('backfills a missing README without rewriting production data and preserves existing documentation', async () => {
  for (const name of [null, 'README.md', 'ReadMe.MD', 'README.rst', 'README']) {
    let head = sha(7),
      tree,
      commit,
      listings = 0;
    const data = {
      version: 1,
      repository: 'team/plane',
      assemblies: [row, { ...row, assembly: 'Other.SLDASM' }],
    };
    const github = new GitHub({ token: async () => 'test' }, 'unused', {
      fetch: async (url, options) => {
        const route = url.slice('https://api.github.com/repos/team/plane/'.length);
        const body = options.body && JSON.parse(options.body);
        switch (route) {
          case 'git/ref/heads/cutpilot-data':
            return Response.json({ object: { sha: head } });
          case 'contents/production.json?ref=' + head:
            return Response.json(data);
          case 'contents?ref=' + head:
            listings++;
            return Response.json([
              { name: 'production.json' },
              { name: 'step' },
              ...(name ? [{ name }] : []),
            ]);
          case 'branches/design%2Fone':
            return Response.json({ commit: { sha: row.commit } });
          case 'git/commits/' + head:
            return Response.json({ tree: { sha: sha(6) } });
          case 'git/trees':
            tree = body;
            return Response.json({ sha: sha(8) });
          case 'git/commits':
            commit = body;
            return Response.json({ sha: sha(9) });
          case 'git/refs/heads/cutpilot-data':
            head = body.sha;
            return Response.json({});
          default:
            throw Error(route);
        }
      },
    });
    const client = new Production(github);
    const remote = await client.read(source);
    assert.equal(remote.needsReadme, !name);
    assert.equal(tree, undefined);
    await client.write(source, head, name ? { ...row, parts: [{ name: 'Edited' }] } : remote.assembly);
    assert.equal(tree.base_tree, sha(6));
    assert.deepEqual(
      tree.tree.map((e) => e.path),
      [name ? 'production.json' : 'README.md']
    );
    assert.deepEqual(commit.parents, [sha(7)]);
    if (!name) {
      assert.equal(commit.message, '[via CutPilot] Add tracking branch README');
      assert.deepEqual((await client.load('team/plane')).data, data);
    }
    assert.equal((await client.read(source)).needsReadme, false);
    assert.equal(listings, 1);
  }
});

test('STEP sharing defaults on, tracks model dependencies and rebuilds placements without SolidWorks', async (t) => {
  const steps = require('../electron/step-bundle.cjs');
  const { prepare } = require('../electron/solidworks.cjs');
  const { sha: hash } = require('../electron/github.cjs');
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'CutPilot STEP '));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const file = 'Wings/Rib.sldprt',
    key = file + '\nDefault',
    step = path.join(folder, 'local.step');
  const model = {
    ...source,
    configuration: 'Default',
    files: { [source.assembly]: sha(10), [file]: sha(11), 'data.csv': sha(13) },
    commit: row.commit,
  };
  const data = 'ISO-10303-21;\nEND-ISO-10303-21;';
  await fs.writeFile(step, data);
  const manifest = {
    configuration: 'Default',
    assemblyFiles: [source.assembly, file],
    warnings: [],
    profileCache: folder,
    definitions: [{ key, path: file, configuration: 'Default', step, dependencies: [file, 'data.csv'] }],
    occurrences: [
      {
        key,
        name: 'Rib-1',
        frame: [
          [1, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      },
    ],
  };
  await steps.remember(folder, model, { ...manifest, partialImport: true });
  assert.equal((await steps.status(folder, model, {})).stepBytes, 0);
  await steps.remember(folder, model, manifest);
  let blob,
    tree,
    document,
    uploads = 0;
  const github = {
    directory: folder,
    snapshot: async () => model,
    json: async (route) => {
      if (route.includes('/branches/')) return { commit: { sha: model.commit } };
      if (route.includes('/git/commits/')) return { tree: { sha: sha(4) } };
      throw Object.assign(new Error('No data branch'), { status: 404 });
    },
    request: async (route, options) => {
      const body = JSON.parse(options.body);
      if (route.endsWith('/git/blobs')) {
        uploads++;
        blob = Buffer.from(body.content, 'base64');
        assert.equal(require('node:zlib').gunzipSync(blob).toString().includes('local.step'), false);
        return Response.json({
          sha: hash(Buffer.concat([Buffer.from('blob ' + blob.length + '\0'), blob]), 'sha1'),
        });
      }
      if (route.endsWith('/git/trees')) {
        tree = body.tree;
        document = JSON.parse(tree[0].content);
      }
      return Response.json({ sha: sha(5) });
    },
  };
  const client = new Production(github);
  assert.ok((await client.read(model)).stepBytes > 0);
  const trackingRow = { key, revision: 'b'.repeat(64), geometry: 'a'.repeat(64), placements: ['occurrence'] };
  const assembly = {
    ...row,
    configuration: 'Default',
    files: model.files,
    parts: [{ ...trackingRow, notes: 'private-note' }],
  };
  await client.write(model, null, assembly, undefined, false);
  assert.deepEqual(
    tree.map((entry) => entry.path),
    ['production.json', 'README.md']
  );
  assert.equal(blob, undefined);
  await client.write(model, null, assembly);
  assert.equal(tree.length, 3);
  assert.equal(tree[2].path, 'README.md');
  assert.match(tree[1].path, /^step\/[0-9a-f]{64}\.json\.gz$/);
  assert.equal((await steps.status(folder, model, document)).stepShared, true);
  const unrelated = { ...model, files: { ...model.files, 'Other.SLDPRT': sha(33) } };
  assert.equal((await steps.status(folder, unrelated, document)).stepShared, true);
  assert.ok((await steps.status(folder, unrelated, {})).stepBytes);
  const second = {
    directory: path.join(folder, 'other'),
    snapshot: async () => ({ ...model, commit: sha(12) }),
    request: async () => new Response(blob),
    materialize: async () => {
      throw new Error('Unexpected SolidWorks launch');
    },
  };
  const production = { github: second, load: async () => ({ data: document }) };
  const result = await prepare(second, source, null, {
    production,
    directory: second.directory,
    cad: async (request) => {
      assert.equal(request.source.commit, sha(12));
      assert.deepEqual(request.manifest.occurrences, manifest.occurrences);
      assert.deepEqual(request.manifest.teamParts, [trackingRow]);
      const local = request.manifest.definitions[0].step;
      assert.ok(local.startsWith(second.directory));
      assert.equal(await fs.readFile(local, 'utf8'), data);
      return { parts: [{}] };
    },
  });
  assert.equal(result.parts.length, 1);
  const outdated = { ...model, files: { ...model.files, [file]: sha(25) } };
  assert.equal((await steps.status(second.directory, outdated, document)).stepOutdated, true);
  const previous = document.assemblies[0];
  document.assemblies[0] = { ...previous, files: outdated.files };
  assert.equal((await steps.reuse(production, model)).teamParts, undefined);
  await assert.rejects(steps.reuse(production, model, undefined, true), /shared CAD changed/);
  document.assemblies[0] = previous;
  for (const change of [
    { branch: 'design/two' },
    { files: { ...model.files, [file]: sha(22) } },
    { files: { ...model.files, 'data.csv': sha(23) } },
  ])
    assert.equal(await steps.reuse(production, { ...model, ...change }, folder), undefined);
  await assert.rejects(steps.reuse(production, { ...model, configuration: 'Other' }, folder), /Invalid STEP/);
  blob[3] ^= 1;
  await assert.rejects(steps.reuse(production, model, folder), /Invalid STEP/);
  const first = document;
  const slotPath = tree[1].path;
  const firstKey = Object.keys(first.steps)[0];
  client.load = async () => ({ head: sha(5), data: first });
  await client.write(unrelated, sha(5), { ...assembly, parts: [{ name: 'Renamed' }] });
  assert.equal(uploads, 1);
  assert.deepEqual(
    tree.map((e) => e.path),
    ['production.json']
  );
  model.files[file] = sha(24);
  model.commit = sha(25);
  const revised = { ...assembly, commit: model.commit };
  assert.equal((await steps.status(folder, model, first)).stepBytes, 0);
  await steps.remember(folder, model, manifest);
  await client.write(model, sha(5), revised);
  assert.equal(uploads, 2);
  assert.equal(tree[1].path, slotPath);
  assert.equal(Object.keys(document.steps).length, 1);
  assert.equal(document.steps[firstKey], undefined);
  assert.equal(Object.keys(document.stepModels).length, 1);
  assert.equal((await steps.status(folder, model, document)).stepShared, true);
  assert.equal((await steps.status(folder, unrelated, document)).stepShared, undefined);
  assert.equal(
    (await fs.readdir(path.join(folder, 'assembly-step-v2'))).filter((f) => f.endsWith('.gz')).length,
    1
  );
  const secondBranch = { ...model, branch: 'prototype-2' };
  const current = document;
  client.load = async () => ({ head: sha(6), data: current });
  await steps.remember(folder, secondBranch, manifest);
  await client.write(secondBranch, sha(6), { ...revised, branch: secondBranch.branch });
  assert.notEqual(tree[1].path, slotPath);
  assert.equal(Object.keys(document.steps).length, 2);
  const next = { ...model, preparedCommit: model.commit };
  const tracker = { ...first, spreadsheetId: 'X'.repeat(32) };
  client.load = async () => ({ head: sha(7), data: tracker });
  assert.deepEqual(await client.shareStep(next, sha(6)), { conflict: true });
  await assert.rejects(client.shareStep({ ...next, preparedCommit: sha(8) }, sha(7)), /latest CAD/);
  await assert.rejects(
    client.shareStep({ ...next, commit: sha(8), preparedCommit: sha(8) }, sha(7)),
    /updates/
  );
  assert.equal(uploads, 3);
  await client.shareStep(next, sha(7));
  assert.equal(uploads, 4);
  assert.deepEqual(
    tree.map((entry) => entry.path),
    ['production.json', slotPath]
  );
  assert.deepEqual(document.assemblies, tracker.assemblies);
  assert.equal(document.spreadsheetId, tracker.spreadsheetId);
  client.load = async () => ({ head: sha(8), data: document });
  assert.deepEqual(await client.shareStep(next, sha(8)), { head: sha(8) });
  assert.equal(uploads, 4);
  assert.equal((await steps.status(folder, model, document)).stepShared, true);
});

test('recovers a v0.5.0 export after unrelated commits advanced the tracker', async () => {
  const steps = require('../electron/step-bundle.cjs');
  const files = { [source.assembly]: sha(3), 'Tail.SLDASM': sha(4) };
  const current = { ...source, files: { ...files, 'Tail.SLDASM': sha(5) }, commit: sha(6) };
  const key = steps.keyFor(source, files);
  const original = {
    version: 1,
    repository: 'team/plane',
    steps: { [key]: sha(7) },
    assemblies: [{ ...row, files: { [source.assembly]: sha(3) } }],
  };
  const client = new Production({
    directory: 'unused',
    snapshot: async (_repo, commit) => {
      assert.equal(commit, row.commit);
      return { files };
    },
    json: async (route) => {
      if (route.includes('/git/ref/')) return { object: { sha: sha(8) } };
      if (route.includes('/commits?'))
        return [
          {
            sha: sha(9),
            commit: { message: '[via CutPilot] Update cutting progress for ' + source.assembly },
          },
        ];
      return [];
    },
    request: async (route) =>
      Response.json(
        route.endsWith(sha(9))
          ? original
          : { ...original, assemblies: [{ ...original.assemblies[0], commit: current.commit }] }
      ),
  });
  assert.equal((await client.read(current)).stepShared, true);
  assert.equal(
    (await client.read({ ...current, files: { ...current.files, [source.assembly]: sha(10) } })).stepShared,
    undefined
  );
});

test('imports a local SLDPRT from a disposable copy without creating a GitHub tracker', async (t) => {
  const { importPart } = require('../electron/solidworks.cjs');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'CutPilot part '));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const original = path.join(directory, 'Tail rib.SLDPRT');
  await fs.writeFile(original, 'original');
  let source;
  async function exportPart(_exe, request) {
    source = request.directory;
    assert.deepEqual(await fs.readdir(source), ['Tail rib.SLDPRT']);
    await fs.writeFile(path.join(source, request.assembly), 'temporary');
    await fs.mkdir(request.output);
    const step = path.join(request.output, '0000.step');
    await fs.writeFile(step, 'exported');
    return { definitions: [{ step }], warnings: ['Verify profile'] };
  }
  const cad = async (request) => {
    assert.equal(request.action, 'import');
    assert.equal(path.basename(request.path), 'Tail rib.step');
    assert.equal(await fs.readFile(request.path, 'utf8'), 'exported');
    return { parts: [{ quantity: 1 }] };
  };
  const project = await importPart(original, { directory, cad, exportPart });
  assert.equal(project.source, 'Tail rib.SLDPRT');
  assert.equal(project.gitSource, undefined);
  assert.equal(project.parts[0].cadFile, project.source);
  assert.deepEqual(project.sourceWarnings, ['Verify profile']);
  await assert.rejects(fs.stat(source), { code: 'ENOENT' });
  await assert.rejects(
    importPart(original, {
      directory,
      cad,
      exportPart: async (_exe, request) => {
        source = request.directory;
        return { definitions: [], warnings: ['No geometry'] };
      },
    }),
    /No geometry/
  );
  await assert.rejects(fs.stat(source), { code: 'ENOENT' });
  assert.equal(await fs.readFile(original, 'utf8'), 'original');
});

test('a local handoff verifies origin, branch and assembly before caching the checkout', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'CutPilot handoff '));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: folder, windowsHide: true });
  git('init', '-q', '-b', source.branch);
  git('remote', 'add', 'origin', 'https://github.com/Team/Plane.git');
  await fs.mkdir(path.join(folder, 'Wings'));
  await fs.writeFile(path.join(folder, source.assembly), 'CAD');
  const client = new GitHub({}, folder);
  const open = (extra) =>
    openSelection(
      argument([
        '--solidlocker=' + Buffer.from(JSON.stringify({ ...source, folder, ...extra })).toString('base64url'),
      ]),
      client
    );
  await assert.rejects(open({ branch: 'other' }));
  await assert.rejects(open({ repository: 'other/plane' }));
  await assert.rejects(open({ assembly: '../other.sldasm' }));
  assert.deepEqual(await open({}), source);
  const part = 'Wings/Rib.SlDPrT';
  await fs.writeFile(path.join(folder, part), 'CAD');
  assert.deepEqual(await open({ assembly: part }), { ...source, assembly: part });
  await assert.rejects(open({ assembly: '../Rib.SLDPRT' }));
  await assert.rejects(open({ assembly: part, branch: 'other' }));
  await fs.writeFile(path.join(folder, part + '.bak'), 'CAD');
  await assert.rejects(open({ assembly: part + '.bak' }));
  assert.equal(
    JSON.parse(await fs.readFile(client.checkoutFile(source.repository), 'utf8')),
    await fs.realpath(folder)
  );
});

test('legacy compact reports still support publishing and read-only previews', async () => {
  const key = require('node:crypto')
    .createHash('sha256')
    .update(JSON.stringify([source.repository.toLowerCase(), source.branch, source.assembly, '']))
    .digest('hex');
  const sheet = {
    properties: { sheetId: 2, title: 'Old report', gridProperties: { rowCount: 1002 } },
    developerMetadata: [{ metadataKey: 'cutpilot.report', metadataValue: key }],
  };
  let values = [
      [
        'Part label',
        'Material',
        'Thickness (mm)',
        'Required',
        'Spare',
        'Pieces cut',
        'Comments',
        'CutPilot ID',
        'Revision',
      ],
    ],
    writes = 0;
  const api = new GoogleSheets(async (route, options) => {
    if (route.includes('?fields=')) return { sheets: [sheet] };
    if (route.includes('/values/')) return { values };
    writes++;
    const requests = options.body.requests;
    const write = requests.find((r) => r.updateCells);
    assert.ok(requests.some((r) => r.mergeCells?.range.endColumnIndex === 7));
    sheet.developerMetadata.push(requests.at(-1).createDeveloperMetadata.developerMetadata);
    values = write.updateCells.rows.map((row) => row.values.map((c) => Object.values(c.userEnteredValue)[0]));
    assert.match(values[0][0], /Edit directly in CutPilot whenever possible to avoid conflicts/);
    assert.match(values[0][0], /edit only columns B–G .*comments.*break sync/);
    assert.equal(write.updateCells.rows[2].values[6].userEnteredValue.stringValue, '=test');
  });
  const p = {
    gitSource: source,
    teamBase: {},
    parts: [
      {
        id: 'rib',
        included: true,
        revision: 'a',
        name: 'Rib',
        material: 'Ply',
        cut: 1,
        quantity: 4,
        notes: '=test',
      },
    ],
  };
  const id = 'a'.repeat(30);
  const published = await api.report(id, p);
  values[2][5] = 3;
  const auto = await api.report(id, { gitSource: source, teamBase: true }, 'watch');
  assert.equal(auto.publication, published.publication);
  assert.equal(auto.rows[0].cut, 3);
  values.shift(); // older reports have no frozen warning
  assert.equal((await api.report(id, p, true)).rows[0].cut, 3);
  assert.equal(
    (await api.report(id, { ...p, gitSource: { ...source, branch: 'main' } }, 'watch')).rows,
    undefined
  );
  values[0][0] = 'Broken header';
  await assert.rejects(api.report(id, p, 'watch'), /columns changed/);
  await assert.rejects(api.report(id, { ...p, gitSource: { ...source, branch: 'main' } }, true), /Publish/);
  assert.equal(writes, 1);
});
