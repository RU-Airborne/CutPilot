import type { ChildAssembly } from './production';
import type { Part, Project } from './types';
import { needsPreparation } from './github';
import { taperMode } from './taper';
import { stockThickness } from './stock';
import { sameMirrorCut } from './cutComparison';

type Row = ChildAssembly['parts'][number];
const key = (path: string, configuration = '') => JSON.stringify([path, configuration]);
const stock = (s: string) => s.trim().toLowerCase();
function fits(p: Part, r: Row) {
  if (
    !r ||
    !r.included ||
    r.key !== p.git?.key ||
    r.revision !== p.revision ||
    r.geometry !== p.git?.geometry ||
    r.mode !== (p.profileOptions ? taperMode(p) : '') ||
    typeof r.material !== 'string' ||
    !Number.isInteger(r.cut) ||
    r.cut < 0 ||
    !Number.isInteger(r.quantity) ||
    r.quantity < 1
  )
    return false;
  return (
    stockFits(p, r) &&
    p.grain === r.grain &&
    (p.grain === 'free' || (p.grainAngle - r.grainAngle) % 180 === 0)
  );
}
function stockFits(p: Part, r: Row) {
  if (stock(p.material) && stock(p.material) !== stock(r.material)) return false;
  const a = stockThickness(p),
    b = r.stockThickness ?? p.thickness;
  return a === b || (a != null && b != null && Number.isFinite(b) && Math.abs(a - b) <= 0.001);
}

// Only cuts entered in the source assembly can travel to another tracker.
// Its displayed total can already contain credits from the project being opened.
function directCount(row: Row) {
  const inherited = row.subassemblyCut ?? 0;
  if (!Number.isInteger(inherited) || inherited < 0 || inherited > row.cut || row.previous) return 0;
  return Math.min(row.quantity, row.cut - inherited);
}

// A grouped parent row may cover several different subassemblies. Attribute
// only the minimum that must belong to this child, even if all other placements
// were cut first. Never guess using the part file or display label alone.
function parentCount(parent: ChildAssembly, row: Row, names: Set<string>) {
  const copies = parent.assemblyCopies ?? 1;
  if (
    !Array.isArray(row.containers) ||
    !row.containers.length ||
    !Number.isInteger(copies) ||
    copies < 1 ||
    copies > 1000
  )
    return 0;
  let inside = 0;
  for (const path of row.containers) {
    if (typeof path !== 'string') return 0;
    let name = path;
    while (name) {
      if (names.has(name)) {
        inside++;
        break;
      }
      const slash = name.lastIndexOf('/');
      if (slash < 0) break;
      name = name.slice(0, slash);
    }
  }
  const outside = (row.containers.length - inside) * copies;
  return Math.max(0, Math.min(inside * copies, directCount(row) - outside));
}

// A Mirror… file is a candidate only. The parent must contain its original
// assembly, and the mirrored part must reference the original CAD file.
const unmirror = (path: string) => path.replace(/(^|\/)Mirror(?:ed)?[ _-]*(?=[^/]+$)/i, '$1');
function mirrorSources(project: Project, owners: Map<string, ChildAssembly>) {
  const s = project.gitSource!;
  const sources = new Map<string, { child: ChildAssembly; originals: Part[] }>();
  for (const ref of s.subassemblies ?? []) {
    const path = unmirror(ref.path);
    if (path === ref.path || !s.files[ref.path]) continue;
    const names = [...owners].filter(
      ([, child]) => child.assembly === path && child.configuration === ref.configuration
    );
    const child = names[0]?.[1];
    if (!child || (child.assemblyCopies ?? 1) < 2) continue;
    const originals = project.parts.filter(
      (p) =>
        p.git &&
        p.included &&
        !p.previousCut &&
        p.instances?.some((i) => names.some(([name]) => i.assemblyPath.startsWith(name + '/')))
    );
    sources.set(ref.name, { child, originals });
  }
  return sources;
}

export function withSubassemblyCuts(project: Project, related: ChildAssembly[]): Project {
  const s = project.gitSource;
  if (
    !s ||
    project.googleSheet ||
    project.partialImport ||
    project.exportBlocked ||
    needsPreparation(project)
  )
    return project;
  const paths = s.assemblyFiles.filter((f) => f !== s.assembly && /\.sldasm$/i.test(f));
  const available = new Map<string, ChildAssembly>();
  const parents = new Map<string, { assembly: ChildAssembly; names: Set<string> }>();
  for (const other of related) {
    if (
      other.branch !== s.branch ||
      other.assembly === s.assembly ||
      !Array.isArray(other.parts) ||
      !other.files?.[other.assembly]
    )
      continue;
    const id = key(other.assembly, other.configuration);
    if (paths.includes(other.assembly)) {
      // A stale team snapshot must not hide a current local assembly. A
      // linked workspace tracks its cuts in Sheets independently of GitHub.
      if (other.files[other.assembly] !== s.files[other.assembly]) continue;
      if (!available.get(id)?.linkedSheet) available.set(id, other);
    } else if (
      Array.isArray(other.subassemblies) &&
      other.files[other.assembly] === s.files[other.assembly] &&
      other.files[s.assembly] === s.files[s.assembly]
    ) {
      const names = new Set(
        other.subassemblies
          .filter(
            (a) => a?.path === s.assembly && a.configuration === s.configuration && typeof a.name === 'string'
          )
          .map((a) => a.name)
      );
      if (names.size && !parents.get(id)?.assembly.linkedSheet) parents.set(id, { assembly: other, names });
    }
  }
  const owners = new Map<string, ChildAssembly>();
  if (s.subassemblies) {
    for (const a of s.subassemblies) {
      const child = available.get(key(a.path, a.configuration));
      if (child) owners.set(a.name, child);
    }
  } else {
    // Older imports only saved the hierarchy in SolidWorks occurrence names.
    // Never guess between ambiguous file names or configurations.
    const stem = (f: string) =>
      f
        .split('/')
        .pop()!
        .replace(/\.sldasm$/i, '')
        .toLowerCase();
    for (const part of project.parts)
      for (const instance of part.instances ?? []) {
        const names = instance.assemblyPath.split('/').slice(0, -1);
        names.forEach((name, index) => {
          const files = paths.filter((f) => stem(f) === name.replace(/-\d+$/, '').toLowerCase());
          if (files.length !== 1) return;
          const options = [...available.values()].filter((a) => a.assembly === files[0]);
          if (options.length === 1) owners.set(names.slice(0, index + 1).join('/'), options[0]);
        });
      }
  }
  const consumed = new Map<Row, number>();
  const mirrors = mirrorSources(project, owners);
  const remaining: { index: number; owner: string; capacity: number }[] = [];
  const direct = (p: Part) => p.cut - (p.subassemblyCut ?? 0);
  const credits = project.parts.map((p, index) => {
    const previous = p.subassemblyCut ?? 0;
    if (!p.git || p.previousCut || (!related.length && p.included && previous)) return previous;
    let inherited = 0;
    function take(assembly: ChildAssembly, capacity: number, supply: (row: Row) => number) {
      const matches = assembly.parts.filter((r) => fits(p, r));
      if (!p.material.trim() && new Set(matches.map((r) => stock(r.material))).size > 1) return 0;
      let usedHere = 0;
      for (const row of matches) {
        const used = consumed.get(row) ?? 0;
        const count = Math.min(
          capacity - usedHere,
          Math.max(0, supply(row) - used),
          p.quantity - inherited,
          100000 - direct(p) - inherited
        );
        if (count <= 0) continue;
        consumed.set(row, used + count);
        usedHere += count;
        inherited += count;
      }
      return usedHere;
    }
    if (p.included) {
      // Each placement can be filled once. A nested assembly's direct cuts
      // and its parent's direct cuts share that placement's capacity.
      for (const instance of p.instances ?? []) {
        const names = instance.assemblyPath.split('/').slice(0, -1);
        let left = project.assemblyCopies ?? 1;
        let mirror = '';
        for (let n = names.length; n > 0 && left > 0; n--) {
          const owner = names.slice(0, n).join('/');
          if (!mirror && mirrors.has(owner)) mirror = owner;
          const child = owners.get(owner);
          if (!child) continue;
          left -= take(child, left, directCount);
        }
        if (mirror && left) remaining.push({ index, owner: mirror, capacity: left });
      }
      for (const { assembly, names } of parents.values())
        take(assembly, p.quantity, (row) => parentCount(assembly, row, names));
    }
    return inherited;
  });

  // Exact placements get first claim regardless of part order. Only additional
  // sets can fill empty mirror placements, using the same per-row cut budget.
  for (const { index, owner, capacity } of remaining) {
    const p = project.parts[index],
      git = p.git!;
    const { child, originals } = mirrors.get(owner)!;
    const copies = child.assemblyCopies!;
    const room = Math.min(capacity, p.quantity - direct(p) - credits[index]);
    if (room <= 0 || !Number.isInteger(copies) || copies < 2) continue;
    const matches = new Set<Row>();
    for (const original of originals) {
      const source = original.git!;
      if (
        source.path !== unmirror(git.path) ||
        !git.files.includes(source.path) ||
        source.configuration !== git.configuration
      )
        continue;
      const candidates = child.parts.filter(
        (r) =>
          consumed.has(r) &&
          r.quantity % copies === 0 &&
          directCount(r) > (consumed.get(r) ?? 0) &&
          fits(original, r) &&
          stockFits(p, r)
      );
      if (candidates.length && sameMirrorCut(original, p)) for (const r of candidates) matches.add(r);
    }
    if (matches.size !== 1) continue;
    const [row] = matches;
    const used = Math.max(consumed.get(row) ?? 0, row.quantity / copies);
    const count = Math.min(room, directCount(row) - used);
    if (count > 0) {
      consumed.set(row, used + count);
      credits[index] += count;
    }
  }
  let changed = false;
  const parts = project.parts.map((p, index) => {
    const inherited = credits[index];
    if (inherited === (p.subassemblyCut ?? 0)) return p;
    changed = true;
    return { ...p, cut: direct(p) + inherited, subassemblyCut: inherited || undefined };
  });
  return changed ? { ...project, parts } : project;
}
