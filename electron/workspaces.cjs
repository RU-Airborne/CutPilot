const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');

// Recent entries point to local workspace snapshots. Switching projects never
// discards cuts or writes those changes into a different portable project file.
function identity(project) {
  const s = project.gitSource;
  return JSON.stringify(
    s
      ? ['github', s.repository.toLowerCase(), s.branch, s.assembly, s.configuration || '']
      : ['local', project.importedAt, project.source]
  );
}
class Workspaces {
  constructor(directory) {
    this.directory = path.join(directory, 'workspaces');
    this.index = path.join(this.directory, 'recent.json');
    this.queue = Promise.resolve();
  }
  serial(fn) {
    const next = this.queue.then(fn);
    this.queue = next.catch(() => {});
    return next;
  }
  async list() {
    try {
      const rows = JSON.parse(await fs.readFile(this.index, 'utf8'));
      if (!Array.isArray(rows)) throw new Error();
      return rows;
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw new Error('The recent project list could not be read.');
    }
  }
  async write(file, value) {
    await fs.mkdir(this.directory, { recursive: true });
    await fs.writeFile(file + '.tmp', JSON.stringify(value));
    await fs.rename(file + '.tmp', file);
  }
  remember(project, filePath) {
    return this.serial(async () => {
      if (
        !project ||
        project.version !== 1 ||
        !Array.isArray(project.parts) ||
        typeof project.name !== 'string'
      )
        throw new Error('Invalid project.');
      const id = createHash('sha256').update(identity(project)).digest('hex');
      const rows = await this.list(),
        previous = rows.find((r) => r.id === id);
      const target = filePath === undefined ? (previous?.filePath ?? null) : filePath;
      const record = {
        id,
        name: project.name,
        source: project.source,
        importedAt: project.importedAt,
        filePath: target,
        openedAt: new Date().toISOString(),
        references: project.gitSource
          ? [...new Set(project.gitSource.subassemblies?.map((a) => a.path))]
          : undefined,
        git: project.gitSource
          ? {
              repository: project.gitSource.repository,
              branch: project.gitSource.branch,
              assembly: project.gitSource.assembly,
              configuration: project.gitSource.configuration,
            }
          : undefined,
      };
      await this.write(path.join(this.directory, id + '.json'), { project, filePath: target });
      // Removing an entry only hides it. Its saved workspace and project file stay intact.
      await this.write(this.index, [record, ...rows.filter((r) => r.id !== id)].slice(0, 20));
      return record;
    });
  }
  // Read sibling snapshots without changing the active document's save path.
  async children(source) {
    const projects = [];
    for (const row of await this.list()) {
      const s = row.git;
      if (
        !s ||
        s.repository.toLowerCase() !== source.repository.toLowerCase() ||
        s.branch !== source.branch ||
        s.assembly === source.assembly ||
        (!source.assemblyFiles.includes(s.assembly) &&
          row.references &&
          !row.references.includes(source.assembly))
      )
        continue;
      const { project: p } = await this.open(row.id);
      const git = p.gitSource;
      if (
        !git ||
        git.repository.toLowerCase() !== source.repository.toLowerCase() ||
        git.branch !== source.branch ||
        git.assembly !== s.assembly ||
        !git.preparedCommit ||
        git.commit !== git.preparedCommit ||
        p.partialImport ||
        p.exportBlocked
      )
        continue;
      if (
        !source.assemblyFiles.includes(s.assembly) &&
        !git.subassemblies?.some((a) => a.path === source.assembly)
      )
        continue;
      projects.push({
        branch: git.branch,
        assembly: git.assembly,
        configuration: git.configuration,
        files: { [git.assembly]: git.files[git.assembly], [source.assembly]: git.files[source.assembly] },
        assemblyCopies: p.assemblyCopies,
        linkedSheet: !!p.googleSheet,
        subassemblies: git.subassemblies,
        parts: p.parts
          .filter((a) => a.git && !a.sourceStale && !a.previousCut)
          .map((a) => ({
            key: a.git.key,
            geometry: a.git.geometry,
            revision: a.revision,
            material: a.material,
            stockThickness: a.stockThickness,
            containers: git.subassemblies?.length
              ? a.instances?.map((i) => i.assemblyPath.split('/').slice(0, -1).join('/'))
              : undefined,
            included: a.included,
            cut: a.cut,
            subassemblyCut: a.subassemblyCut,
            quantity: a.quantity,
            grain: a.grain,
            grainAngle: a.grainAngle,
            mode: a.profileOptions
              ? a.profile?.method === 'larger-face'
                ? 'larger'
                : a.profile?.method === 'smaller-face'
                  ? 'smaller'
                  : 'side'
              : '',
          })),
      });
    }
    return projects;
  }
  open(id) {
    return this.serial(async () => {
      if (
        typeof id !== 'string' ||
        !/^[a-f0-9]{64}$/.test(id) ||
        !(await this.list()).some((r) => r.id === id)
      )
        throw new Error('This project is no longer in Opened before.');
      return JSON.parse(await fs.readFile(path.join(this.directory, id + '.json'), 'utf8'));
    });
  }
  forget(id) {
    return this.serial(async () => {
      const rows = (await this.list()).filter((r) => r.id !== id);
      await this.write(this.index, rows);
      return rows;
    });
  }
}
module.exports = { Workspaces, identity };
