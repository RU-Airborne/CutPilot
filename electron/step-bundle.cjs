const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const zlib = require('node:zlib');
const { repository, sha, bytes } = require('./github.cjs');
const gzip = promisify(zlib.gzip),
  gunzip = promisify(zlib.gunzip);
const limit = 16 * 1024 * 1024,
  expanded = 96 * 1024 * 1024;

// Keep the v0.5.0 key inside the blob for readers that pin the entire tree.
function keyFor(source, files) {
  return sha(
    JSON.stringify([
      'step-v1',
      repository(source.repository).toLowerCase(),
      source.branch,
      source.assembly,
      Object.keys(files)
        .sort()
        .map((file) => [file, files[file]]),
    ])
  );
}
// SolidWorks opens the root document's saved configuration. A change to that
// configuration replaces the previous geometry for this branch and model.
const slotFor = (source) =>
  sha(JSON.stringify([repository(source.repository).toLowerCase(), source.branch, source.assembly]));
const filename = (root, source) => path.join(root, 'assembly-step-v2', slotFor(source) + '.json.gz');
const legacy = (root, key) => path.join(root, 'assembly-step-v1', key + '.json.gz');
function describe(source, files, manifest, key) {
  const names = new Map(Object.keys(files).map((p) => [p.toLowerCase(), p]));
  const inputs = new Set([
    source.assembly,
    ...manifest.assemblyFiles,
    ...manifest.definitions.flatMap((d) => d.dependencies),
    ...(manifest.subassemblies || []).map((a) => a.path),
  ]);
  const paths = [...new Set([...inputs].map((p) => names.get(p.toLowerCase())))].sort();
  return { key, paths, fingerprint: fingerprint(source, files, paths) };
}
function fingerprint(source, files, paths) {
  if (!paths.includes(source.assembly) || paths.some((p) => !Object.hasOwn(files, p))) return;
  return keyFor(source, Object.fromEntries(paths.map((p) => [p, files[p]])));
}
function matches(source, index) {
  return index && index.fingerprint && index.fingerprint === fingerprint(source, source.files, index.paths);
}
function sharedKey(source, data) {
  const index = data.stepModels?.[slotFor(source)];
  const key = matches(source, index) ? index.key : keyFor(source, source.files);
  return data.steps?.[key] ? key : undefined;
}
async function local(root, source) {
  const file = filename(root, source);
  const index = await fs
    .readFile(file + '.index', 'utf8')
    .then(JSON.parse)
    .catch(() => null);
  if (Array.isArray(index?.paths) && matches(source, index)) return { file, key: index.key, index };
  const key = keyFor(source, source.files);
  return { file: legacy(root, key), key };
}
const oid = (data) => sha(Buffer.concat([Buffer.from('blob ' + data.length + '\0'), data]), 'sha1');
function requireValid(ok) {
  if (!ok) throw new Error('Invalid STEP bundle.');
}
function label(value) {
  requireValid(typeof value === 'string' && value.length <= 1024 && !/[\x00-\x1f]/.test(value));
  return value;
}

// Only relative paths already present in the verified snapshot can identify
// parts. No paths from a downloaded bundle are used for reading or writing.
function clean(input, source, files) {
  const names = new Set(Object.keys(files).map((f) => f.toLowerCase()));
  const file = (value) => {
    requireValid(names.has(label(value).toLowerCase()));
    return value;
  };
  const list = (items) => {
    requireValid(Array.isArray(items) && items.length && items.length <= names.size);
    return items.map(file);
  };
  const configuration = label(input.configuration);
  requireValid(!source.configuration || source.configuration === configuration);
  const assemblyFiles = list(input.assemblyFiles);
  requireValid(assemblyFiles.some((p) => p.toLowerCase() === source.assembly.toLowerCase()));
  const keys = new Set();
  requireValid(
    Array.isArray(input.definitions) && input.definitions.length && input.definitions.length <= 1000
  );
  const definitions = input.definitions.map((d) => {
    const { key, configuration, embeddedTitle } = d;
    const path = file(d.path),
      dependencies = list(d.dependencies);
    requireValid(dependencies.some((p) => p.toLowerCase() === path.toLowerCase()));
    requireValid(
      key === path + '\n' + label(configuration) + (embeddedTitle ? '\n' + label(embeddedTitle) : '') &&
        !keys.has(key)
    );
    keys.add(key);
    return { key, path, configuration, dependencies, embeddedTitle: embeddedTitle || undefined };
  });
  requireValid(
    Array.isArray(input.occurrences) && input.occurrences.length && input.occurrences.length <= 1000
  );
  const occurrences = input.occurrences.map(({ key, name, frame }) => {
    requireValid(
      keys.has(key) &&
        Array.isArray(frame) &&
        frame.length === 4 &&
        frame.every(
          (row) =>
            Array.isArray(row) &&
            row.length === 3 &&
            row.every((n) => Number.isFinite(n) && Math.abs(n) < 1e9)
        )
    );
    return { key, name: label(name), frame };
  });
  requireValid(new Set(occurrences.map((o) => o.key)).size === keys.size);
  requireValid(Array.isArray(input.warnings) && input.warnings.length <= 1000);
  let subassemblies;
  if (input.subassemblies !== undefined) {
    requireValid(Array.isArray(input.subassemblies) && input.subassemblies.length <= 5000);
    subassemblies = input.subassemblies.map((a) => ({
      path: file(a.path),
      configuration: label(a.configuration),
      name: label(a.name),
    }));
  }
  return {
    configuration,
    assemblyFiles,
    subassemblies,
    definitions,
    occurrences,
    warnings: input.warnings.map(label),
  };
}
async function remember(root, source, manifest) {
  if (
    manifest.partialImport ||
    manifest.exportBlocked ||
    manifest.warnings.some((s) => /rebuild incomplete|did not rebuild/i.test(s))
  )
    return;
  const key = keyFor(source, source.files),
    bundle = clean(manifest, source, source.files);
  let total = 0;
  for (const [i, d] of bundle.definitions.entries()) {
    const step = manifest.definitions[i].step;
    total += (await fs.stat(step)).size;
    if (total > 64 * 1024 * 1024) return;
    const data = await fs.readFile(step);
    d.content = data.toString('base64');
    d.digest = sha(data);
  }
  const raw = Buffer.from(JSON.stringify({ ...bundle, key }));
  if (raw.length > expanded) return;
  const data = await gzip(raw, { level: 3 });
  if (data.length > limit) return;
  const target = filename(root, source),
    temp = target + '.' + randomUUID(),
    index = describe(source, source.files, bundle, key);
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(temp, data);
    await fs.writeFile(temp + '.index', JSON.stringify(index));
    await fs.rename(temp, target);
    await fs.rename(temp + '.index', target + '.index');
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
    await fs.rm(temp + '.index', { force: true }).catch(() => {});
  }
}
async function unpack(data, key, source, files, work) {
  requireValid(data.length <= limit);
  const bundle = JSON.parse((await gunzip(data, { maxOutputLength: expanded })).toString('utf8'));
  requireValid(bundle.key === key);
  const manifest = clean(bundle, source, files);
  for (const [i, d] of manifest.definitions.entries()) {
    const { content, digest } = bundle.definitions[i];
    requireValid(typeof content === 'string');
    const step = Buffer.from(content, 'base64');
    requireValid(
      step.length &&
        sha(step) === digest &&
        step.subarray(0, 64).toString().trimStart().startsWith('ISO-10303-21;')
    );
    if (work) {
      d.step = path.join(work, i + '.step');
      await fs.writeFile(d.step, step, { flag: 'wx' });
    }
  }
  return manifest;
}
async function reuse(production, source, work, sharedOnly = false) {
  const github = production.github;
  if (!sharedOnly)
    try {
      const cached = await local(github.directory, source);
      return await unpack(await fs.readFile(cached.file), cached.key, source, source.files, work);
    } catch {
      /* Older workspaces may not have a complete local bundle. */
    }
  const repo = repository(source.repository).toLowerCase();
  const doc = (await production.load(repo)).data;
  const key = sharedKey(source, doc);
  if (!key) return;
  const id = doc.steps[key];
  requireValid(/^[a-f0-9]{40}$/.test(id));
  const response = await github.request('/repos/' + repo + '/git/blobs/' + id, {
    headers: { Accept: 'application/vnd.github.raw+json' },
  });
  const data = await bytes(response, limit);
  requireValid(oid(data) === id);
  const manifest = await unpack(data, key, source, source.files, work);
  // Read placements and STEP bytes from the same tracking commit. A fresh
  // computer may produce different tessellation hashes on its first import.
  const rows = doc.assemblies.filter(
    (a) =>
      a.branch === source.branch &&
      a.assembly === source.assembly &&
      (a.configuration || '') === manifest.configuration
  );
  const assembly = rows[0];
  if (
    rows.length === 1 &&
    assembly.files?.[source.assembly] &&
    Object.entries(assembly.files).every(([file, sha]) => source.files[file] === sha) &&
    assembly.parts.length <= 1000 &&
    assembly.parts.every(
      (p) =>
        typeof p?.key === 'string' &&
        /^[a-f0-9]{64}$/.test(p.revision) &&
        /^[a-f0-9]{64}$/.test(p.geometry) &&
        Array.isArray(p.placements) &&
        p.placements.every((id) => typeof id === 'string')
    )
  ) {
    manifest.teamParts = assembly.parts.map(({ key, revision, geometry, placements }) => ({
      key,
      revision,
      geometry,
      placements,
    }));
  }
  if (sharedOnly && !manifest.teamParts)
    throw new Error('The shared CAD changed. Check for updates before joining.');
  return manifest;
}
async function status(root, source, data) {
  if (!source.files) return {};
  if (sharedKey(source, data)) return { stepShared: true };
  const { file } = await local(root, source);
  const stat = await fs.stat(file).catch(() => null);
  const index = data.stepModels?.[slotFor(source)];
  const changed = index && data.steps?.[index.key] && !matches(source, index);
  return { stepBytes: stat?.size || 0, ...(changed ? { stepOutdated: true } : {}) };
}
async function upload(github, source, commit, send) {
  const snapshot = await github.snapshot(source.repository, commit);
  requireValid(snapshot.commit === commit);
  const { file, key, index } = await local(github.directory, { ...source, files: snapshot.files });
  const data = await fs.readFile(file).catch(() => {
    throw new Error('Prepare the current assembly before sharing STEP files.');
  });
  const manifest = await unpack(data, key, source, snapshot.files);
  const model = describe(source, snapshot.files, manifest, key);
  requireValid(model.fingerprint && (!index || model.fingerprint === index.fingerprint));
  const blob = await send('/git/blobs', { encoding: 'base64', content: data.toString('base64') });
  requireValid(blob.sha === oid(data));
  const slot = slotFor(source);
  return {
    slot,
    model,
    entry: { path: 'step/' + slot + '.json.gz', type: 'blob', mode: '100644', sha: blob.sha },
  };
}
module.exports = { remember, reuse, status, upload, keyFor, slotFor, fingerprint };
