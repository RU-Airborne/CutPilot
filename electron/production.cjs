const { repository, linkValid, bytes } = require('./github.cjs');
const steps = require('./step-bundle.cjs');
const { readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const branch = 'cutpilot-data',
  file = 'production.json',
  limit = 8 * 1024 * 1024;
const hash = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
function same(a, b) {
  return (
    a.branch === b.branch && a.assembly === b.assembly && (a.configuration || '') === (b.configuration || '')
  );
}
function selection(source) {
  linkValid(source);
  if (source.branch === branch) throw new Error('Choose a CAD branch.');
  return repository(source.repository).toLowerCase();
}
function checkDocument(data, repo) {
  if (
    data?.version !== 1 ||
    data.repository !== repo ||
    !Array.isArray(data.assemblies) ||
    data.assemblies.some(
      (a) => !a || !Array.isArray(a.parts) || typeof a.branch !== 'string' || typeof a.assembly !== 'string'
    ) ||
    (data.steps !== undefined &&
      (!data.steps ||
        typeof data.steps !== 'object' ||
        Array.isArray(data.steps) ||
        Object.entries(data.steps).some(
          ([k, v]) => !digest.test(k) || typeof v !== 'string' || !hash.test(v)
        ))) ||
    (data.stepModels !== undefined &&
      (!data.stepModels ||
        typeof data.stepModels !== 'object' ||
        Array.isArray(data.stepModels) ||
        Object.entries(data.stepModels).some(
          ([slot, model]) =>
            !digest.test(slot) ||
            typeof model?.key !== 'string' ||
            !digest.test(model.key) ||
            !data.steps?.[model.key] ||
            typeof model.fingerprint !== 'string' ||
            !digest.test(model.fingerprint) ||
            !Array.isArray(model.paths) ||
            !model.paths.length ||
            model.paths.length > 5000 ||
            model.paths.some((p) => typeof p !== 'string' || !p || p.length > 1000)
        ))) ||
    (data.spreadsheetUnlinked !== undefined && typeof data.spreadsheetUnlinked !== 'boolean') ||
    (data.spreadsheetId !== undefined &&
      (typeof data.spreadsheetId !== 'string' || !/^[\w-]{20,150}$/.test(data.spreadsheetId)))
  )
    throw new Error('Unrecognized CutPilot data. The branch was left untouched.');
  return data;
}
// The caller merges from exactly this head. Never write on a stale read,
// even when the other commit touched a different assembly.
class Production {
  constructor(github) {
    this.github = github;
    this.cache = new Map();
  }
  async document(repo, head) {
    const response = await this.github.request('/repos/' + repo + '/contents/' + file + '?ref=' + head, {
      headers: { Accept: 'application/vnd.github.raw+json' },
    });
    return checkDocument(JSON.parse((await bytes(response, limit)).toString('utf8')), repo);
  }
  // v0.5.0 keyed exports by the complete repository tree. The tracker may
  // have advanced since the export, so recover its inputs at upload time.
  async legacyModel(repo, head, key, blob) {
    const [change] = await this.github.json(
      '/repos/' + repo + '/commits?sha=' + head + '&path=step%2F' + key + '.json.gz&per_page=1'
    );
    if (!hash.test(change?.sha)) return;
    const original = await this.document(repo, change.sha);
    if (original.steps?.[key] !== blob) return;
    for (const row of original.assemblies) {
      if (!row.files || !hash.test(row.commit) || !change.commit.message.endsWith('for ' + row.assembly))
        continue;
      const source = { ...row, repository: repo };
      const { files } = await this.github.snapshot(repo, row.commit);
      const paths = Object.keys(row.files);
      if (steps.keyFor(source, files) !== key || paths.some((p) => files[p] !== row.files[p])) continue;
      const fingerprint = steps.fingerprint(source, files, paths);
      if (fingerprint)
        return { slot: steps.slotFor(source), model: { key, paths, fingerprint, legacy: true } };
    }
  }
  async load(repo) {
    let ref;
    try {
      ref = await this.github.json('/repos/' + repo + '/git/ref/heads/' + branch);
    } catch (e) {
      if (e.status !== 404) throw e;
      return { head: null, data: { version: 1, repository: repo, assemblies: [] } };
    }
    const head = ref.object?.sha;
    if (!hash.test(head)) throw new Error('Invalid tracking branch.');
    if (this.cache.get(repo)?.head === head) return this.cache.get(repo);
    const data = await this.document(repo, head);
    const indexed = new Set(Object.values(data.stepModels ?? {}).map((m) => m.key));
    const obsolete = [];
    // Legacy writers appended keys in upload order. Keep only the most recent
    // verified export per model. Leave unidentifiable files untouched.
    for (const [key, blob] of Object.entries(data.steps ?? {}).reverse()) {
      if (indexed.has(key)) continue;
      const old = await this.legacyModel(repo, head, key, blob).catch(() => null);
      if (!old) continue;
      data.stepModels ??= {};
      if (!data.stepModels[old.slot]) data.stepModels[old.slot] = old.model;
      else obsolete.push(key);
    }
    // Inspect the exact parent once per head. Never replace a team's own README,
    // even if it has a different case or extension. Skip incomplete listings.
    const root = await this.github.json('/repos/' + repo + '/contents?ref=' + head).catch(() => null);
    const needsReadme =
      Array.isArray(root) &&
      root.length < 1000 &&
      root.some((f) => f.name === file) &&
      !root.some((f) => /^readme(?:\.|$)/i.test(f.name));
    const result = { head, data, needsReadme, obsolete };
    this.cache.set(repo, result);
    if (this.cache.size > 8) this.cache.delete(this.cache.keys().next().value);
    return result;
  }
  async read(source) {
    const { head, data, needsReadme } = await this.load(selection(source));
    const rows = data.assemblies.filter((a) => same(a, source));
    if (rows.length > 1) throw new Error('Duplicate assembly in shared tracking data.');
    const children = data.assemblies.filter(
      (a) =>
        a.branch === source.branch &&
        a.assembly !== source.assembly &&
        (source.assemblyFiles?.includes(a.assembly) ||
          (Array.isArray(a.subassemblies) && a.subassemblies.some((ref) => ref?.path === source.assembly)))
    );
    return {
      head,
      needsReadme,
      assembly: rows[0],
      children,
      spreadsheetId: data.spreadsheetId,
      spreadsheetUnlinked: !data.spreadsheetId && data.spreadsheetUnlinked,
      ...(await steps.status(this.github.directory, source, data)),
    };
  }
  // Only an explicit link action may replace or remove a repository's tracker.
  // Retry unrelated team writes, but never overwrite a different link seen on retry.
  async setSheet(source, previous, id) {
    const repo = selection(source);
    for (const value of [previous, id]) {
      if (value !== null && (typeof value !== 'string' || !/^[\w-]{20,150}$/.test(value)))
        throw new Error('Invalid spreadsheet ID.');
    }
    for (let attempt = 0; attempt < 4; attempt++) {
      const state = await this.load(repo);
      const current = state.data.spreadsheetId ?? null;
      if (current === id) return;
      if (current !== previous)
        throw new Error('A teammate changed the spreadsheet link. Check the latest link and try again.');
      const next = { ...state.data };
      if (id) {
        next.spreadsheetId = id;
        delete next.spreadsheetUnlinked;
      } else {
        delete next.spreadsheetId;
        next.spreadsheetUnlinked = true;
      }
      const result = await this.#commit(source, state, checkDocument(next, repo), { sheetOnly: true });
      if (!result.conflict) return;
    }
    throw new Error('Team data changed while saving the spreadsheet link. Try again.');
  }
  // Publish geometry independently of joining or migrating the cut tracker.
  async shareStep(source, expected) {
    const repo = selection(source);
    if (!hash.test(source.commit) || source.commit !== source.preparedCommit)
      throw new Error('Prepare the latest CAD before sharing STEP files.');
    const state = await this.load(repo);
    if (expected !== state.head) return { conflict: true };
    const snapshot = await this.github.snapshot(repo, source.branch);
    if (snapshot.commit !== source.commit)
      throw new Error('Check for CAD updates before sharing STEP files.');
    const status = await steps.status(
      this.github.directory,
      { ...source, files: snapshot.files },
      state.data
    );
    if (status.stepShared) return { head: state.head };
    if (!status.stepBytes) throw new Error('Prepare STEP files in SolidWorks before sharing.');
    return this.#commit(source, state, { ...state.data }, { stepCommit: snapshot.commit, stepOnly: true });
  }
  async write(source, expected, assembly, spreadsheetId, includeStep = true) {
    const repo = selection(source),
      base = '/repos/' + repo;
    if (!same(source, assembly) || !hash.test(assembly.commit) || !assembly.parts?.length)
      throw new Error('Invalid shared assembly.');
    const { head, data, needsReadme, obsolete = [] } = await this.load(repo);
    if (expected !== head) return { conflict: true };
    // A client with old CAD must not replace a teammate's newer revision.
    const cad = await this.github.json(base + '/branches/' + encodeURIComponent(source.branch));
    if (cad.commit?.sha !== assembly.commit)
      throw new Error('Check for CAD updates before sharing. Your edits are saved locally.');
    const prior = data.assemblies.find((a) => same(a, assembly));
    // A poll or a retry may follow another user's upload of the same inputs.
    const sendStep =
      includeStep === true && !!(await steps.status(this.github.directory, source, data)).stepBytes;
    // Never restore an explicitly removed link from a cached assembly.
    const sharedId = data.spreadsheetId || (data.spreadsheetUnlinked ? undefined : spreadsheetId);
    const unchanged = !sendStep && sharedId === data.spreadsheetId && isDeepStrictEqual(prior, assembly);
    if (unchanged && !needsReadme) return { head };
    const readmeOnly = unchanged && needsReadme;
    const next = readmeOnly
      ? data
      : checkDocument(
          {
            ...data,
            spreadsheetId: sharedId,
            assemblies: [...data.assemblies.filter((a) => !same(a, assembly)), assembly],
          },
          repo
        );
    return this.#commit(source, { head, data, needsReadme, obsolete }, next, {
      stepCommit: sendStep ? assembly.commit : undefined,
      readmeOnly,
    });
  }
  async #commit(
    source,
    { head, data, needsReadme, obsolete = [] },
    next,
    { stepCommit, readmeOnly, stepOnly, sheetOnly }
  ) {
    const repo = selection(source),
      base = '/repos/' + repo;
    const send = async (route, body, method = 'POST') =>
      (
        await this.github.request(base + route, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      ).json();
    const parent = head ? await this.github.json(base + '/git/commits/' + head) : null;
    if (head && !hash.test(parent?.tree?.sha)) throw new Error('Cannot verify tracking history.');
    const entries = [];
    if (stepCommit) {
      const { slot, model, entry } = await steps.upload(this.github, source, stepCommit, send);
      const previous = data.stepModels?.[slot];
      next.stepModels = { ...data.stepModels, [slot]: model };
      next.steps = { ...data.steps, [model.key]: entry.sha };
      if (previous && previous.key !== model.key) delete next.steps[previous.key];
      // v0.5.0 named exports by revision. Only remove a legacy file when
      // the prior CAD snapshot proves it belongs to this branch and model.
      const cleanup = stepOnly ? [] : previous?.legacy ? [...obsolete, previous.key] : obsolete;
      for (const key of cleanup) {
        entries.push({ path: 'step/' + key + '.json.gz', type: 'blob', mode: '100644', sha: null });
        if (key !== model.key) delete next.steps[key];
      }
      entries.push(entry);
      checkDocument(next, repo);
    }
    if (!readmeOnly) {
      const content = JSON.stringify(next) + '\n';
      if (Buffer.byteLength(content) > limit) throw new Error('Shared tracking data exceeds 8 MB.');
      entries.unshift({ path: file, mode: '100644', type: 'blob', content });
    }
    if (!head || needsReadme) {
      const content = await readFile(join(__dirname, 'cutpilot-data.md'), 'utf8');
      entries.push({ path: 'README.md', mode: '100644', type: 'blob', content });
    }
    const tree = await send('/git/trees', { base_tree: parent?.tree?.sha, tree: entries });
    const message = sheetOnly
      ? '[via CutPilot] ' + (next.spreadsheetId ? 'Link' : 'Unlink') + ' team spreadsheet'
      : readmeOnly
        ? '[via CutPilot] Add tracking branch README'
        : stepOnly
          ? '[via CutPilot] Share STEP files for ' + source.assembly
          : '[via CutPilot] Update cutting progress for ' + source.assembly;
    const commit = await send('/git/commits', { message, tree: tree.sha, parents: head ? [head] : [] });
    if (!hash.test(commit.sha)) throw new Error('Invalid tracking commit.');
    try {
      if (head) await send('/git/refs/heads/' + branch, { sha: commit.sha, force: false }, 'PATCH');
      else await send('/git/refs', { ref: 'refs/heads/' + branch, sha: commit.sha });
    } catch (e) {
      if ([409, 422].includes(e.status) && (await this.load(repo)).head !== head) return { conflict: true };
      throw e;
    }
    this.cache.set(repo, {
      head: commit.sha,
      data: next,
      needsReadme: false,
      obsolete: stepCommit && !stepOnly ? [] : obsolete,
    });
    return { head: commit.sha };
  }
}
module.exports = { Production };
