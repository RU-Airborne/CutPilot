const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const steps = require('./step-bundle.cjs');
const crypto = require('node:crypto');
const { createInterface } = require('node:readline');
function readProgress(stream, report) {
  createInterface({ input: stream }).on('line', (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof event?.message === 'string') report(event);
  });
}
function convert(exe, request, children, report = () => {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(child);
    child.stdout.setEncoding('utf8');
    let output = '',
      done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      children.delete(child);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error('SolidWorks preparation timed out. Close any SolidWorks dialogs and retry.'));
    }, 15 * 60000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (output.length > 20 * 1024 * 1024) {
        child.kill();
        finish(new Error('SolidWorks returned too much data.'));
      }
    });
    readProgress(child.stderr, (event) => {
      if (!done) report(event);
    });
    child.stdin.on('error', () => {});
    child.on('error', () => finish(new Error('The SolidWorks bridge is missing. Reinstall CutPilot.')));
    child.on('close', () => {
      try {
        const response = JSON.parse(output);
        if (!response.ok) throw new Error(response.error);
        finish(null, response.result);
      } catch (e) {
        finish(
          new Error(
            e instanceof SyntaxError
              ? 'SolidWorks preparation stopped unexpectedly. Close any SolidWorks dialogs and retry.'
              : e.message
          )
        );
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}
async function prepare(
  github,
  selection,
  commit,
  { production, team = false, directory, exe, cad, children, report = () => {} }
) {
  report({ message: 'Checking the GitHub revision' });
  const snapshot = await github.snapshot(selection.repository, commit || selection.branch);
  if (!snapshot.files[selection.assembly]) throw new Error('The selected model is missing from this branch.');
  const model = { ...selection, ...snapshot };
  const scope = crypto.createHash('sha256').update(selection.repository.toLowerCase()).digest('hex');
  const cache = path.join(directory, 'conversion-v1', scope);
  if (production) {
    report({ message: 'Looking for matching STEP files' });
    const temp = path.join(directory, 'solidworks', crypto.randomUUID());
    try {
      await fs.mkdir(temp, { recursive: true });
      const manifest = await steps.reuse(production, model, temp, team);
      if (manifest) {
        report({ message: 'Reusing matching STEP files and assembly placements' });
        if (team) {
          const { assembly } = await production.read({ ...model, configuration: manifest.configuration });
          if (!assembly || !Object.entries(assembly.files).every(([file, sha]) => model.files[file] === sha))
            throw new Error('The shared CAD changed. Check for updates before joining.');
          manifest.teamParts = assembly.parts.map(({ key, revision, geometry, placements }) => ({
            key,
            revision,
            geometry,
            placements,
          }));
        } else manifest.profileCache = path.join(cache, 'profiles');
        const project = await cad({ action: 'import-native', manifest, source: model }, report);
        if (project.parts?.length && !project.partialImport && !project.exportBlocked) return project;
      }
      if (team) throw new Error('Could not load the complete shared STEP export. Check for CAD updates.');
    } catch (error) {
      if (team) throw error;
      report({ message: 'Could not reuse STEP files. Checking the original CAD.' });
    } finally {
      await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }
  if (process.platform !== 'win32') {
    if (commit) throw new Error('Prepare this assembly on Windows with SolidWorks installed.');
    return {
      version: 1,
      name: path.posix.basename(selection.assembly).replace(/\.sld(asm|prt)$/i, ''),
      source: selection.repository + ' / ' + selection.assembly,
      importedAt: new Date().toISOString(),
      parts: [],
      gitSource: {
        ...selection,
        ...snapshot,
        assemblyFiles: [selection.assembly],
        preparedCommit: '',
        autoUpdate: true,
      },
    };
  }
  report({ message: 'Checking the local CAD cache' });
  const cached = await github.materialize(selection, snapshot, report);
  const work = path.join(directory, 'solidworks', crypto.randomUUID());
  await fs.mkdir(work, { recursive: true });
  try {
    // SolidWorks may rewrite reference locations in this disposable copy.
    // The original checkout and immutable GitHub snapshot are never modified.
    report({ message: 'Copying CAD files to the working folder' });
    const source = path.join(work, 'source');
    await fs.cp(cached.directory, source, { recursive: true });
    report({ message: 'Starting the SolidWorks importer' });
    const manifest = await convert(
      exe,
      {
        directory: source,
        assembly: selection.assembly,
        versions: snapshot.files,
        stepCache: path.join(cache, 'step'),
        output: path.join(work, 'step'),
      },
      children,
      report
    );
    manifest.profileCache = path.join(cache, 'profiles');
    report({
      message: `Generating cut profiles and preview meshes for ${manifest.definitions.length} part definitions`,
    });
    const project = await cad({ action: 'import-native', manifest, source: model }, report);
    if (project.parts?.length && !project.partialImport && !project.exportBlocked)
      await steps.remember(directory, project.gitSource, manifest).catch(() => {});
    return project;
  } finally {
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
// Local parts have no repository identity. Export only a disposable copy and
// use the existing STEP reader for profiles, multi-body grouping and previews.
async function importPart(
  filename,
  { directory, exe, cad, children, report = () => {}, exportPart = convert }
) {
  const file = path.basename(filename);
  if (!/\.sldprt$/i.test(file)) throw new Error('Choose a SolidWorks part file.');
  const work = path.join(directory, 'solidworks', crypto.randomUUID());
  const source = path.join(work, 'source');
  try {
    await fs.mkdir(source, { recursive: true });
    await fs.copyFile(filename, path.join(source, file));
    report({ message: 'Preparing ' + file + ' in SolidWorks' });
    const manifest = await exportPart(
      exe,
      {
        directory: source,
        assembly: file,
        versions: {},
        output: path.join(work, 'step'),
        stepCache: path.join(work, 'cache'),
      },
      children,
      report
    );
    const warnings = manifest.warnings ?? [];
    if (manifest.partialImport || manifest.definitions?.length !== 1 || !manifest.definitions[0].step)
      throw new Error(warnings.join(' ') || 'SolidWorks could not export this part.');
    const step = path.join(work, path.parse(file).name + '.step');
    await fs.copyFile(manifest.definitions[0].step, step);
    const project = await cad({ action: 'import', path: step }, report);
    return {
      ...project,
      source: file,
      sourceWarnings: warnings,
      exportBlocked: !!manifest.exportBlocked,
      parts: project.parts.map((p) => ({ ...p, cadFile: file })),
    };
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}
module.exports = { prepare, convert, readProgress, importPart };
