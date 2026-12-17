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

// The native bridge resolves the saved configuration of the root document.
// Hash the entire input tree (including external tables and new references).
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
const filename = (root, key) => path.join(root, 'assembly-step-v1', key + '.json.gz');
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
  const target = filename(root, key),
    temp = target + '.' + randomUUID();
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(temp, data);
    await fs.rename(temp, target);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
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
async function reuse(production, source, work) {
  const github = production.github,
    key = keyFor(source, source.files);
  try {
    return await unpack(await fs.readFile(filename(github.directory, key)), key, source, source.files, work);
  } catch {
    /* Older workspaces may not have a complete local bundle. */
  }
  const repo = repository(source.repository).toLowerCase();
  const id = (await production.load(repo)).data.steps?.[key];
  if (!id) return;
  requireValid(/^[a-f0-9]{40}$/.test(id));
  const response = await github.request('/repos/' + repo + '/git/blobs/' + id, {
    headers: { Accept: 'application/vnd.github.raw+json' },
  });
  const data = await bytes(response, limit);
  requireValid(oid(data) === id);
  return unpack(data, key, source, source.files, work);
}
async function status(root, source, data) {
  if (!source.files) return {};
  const key = keyFor(source, source.files);
  if (data.steps?.[key]) return { stepShared: true };
  const stat = await fs.stat(filename(root, key)).catch(() => null);
  return { stepBytes: stat?.size || 0 };
}
async function upload(github, source, commit, send) {
  const snapshot = await github.snapshot(source.repository, commit);
  requireValid(snapshot.commit === commit);
  const key = keyFor(source, snapshot.files);
  const data = await fs.readFile(filename(github.directory, key)).catch(() => {
    throw new Error('Prepare the current assembly before sharing STEP files.');
  });
  await unpack(data, key, source, snapshot.files);
  const blob = await send('/git/blobs', { encoding: 'base64', content: data.toString('base64') });
  requireValid(blob.sha === oid(data));
  return { key, entry: { path: 'step/' + key + '.json.gz', type: 'blob', mode: '100644', sha: blob.sha } };
}
module.exports = { remember, reuse, status, upload, keyFor };
