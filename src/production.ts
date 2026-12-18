import type { CutHistory, GitSelection, GitSource, Part, Project, RecordedCut } from './types';
import { ready, validateProject } from './model';
import { validLabel } from './partLabel';
import { selectTaperProfile, taperMode } from './taper';

const fields = [
  'name',
  'customLabel',
  'material',
  'stockThickness',
  'quantity',
  'spare',
  'spareOverride',
  'grain',
  'grainAngle',
  'included',
  'reviewed',
  'notes',
  'cut',
  'subassemblyCut',
  'cutDate',
  'allocationId',
  'splitOrigin',
] as const;
type Row = Pick<Part, (typeof fields)[number]> & {
  id: string;
  revision: string;
  key: string;
  geometry: string;
  files: string[];
  placements: string[];
  containers?: string[];
  previous: number;
  mode: string;
  prior?: {
    commit?: string;
    geometry?: string;
    revision: string;
    material: string;
    cutDate?: string;
    method?: string;
  };
};
export interface Assembly extends Omit<GitSelection, 'repository'> {
  report?: import('./teamReport').ReportState;
  subassemblies?: GitSource['subassemblies'];
  assemblyCopies?: number;
  commit: string;
  updatedAt: string;
  files: Record<string, string>;
  parts: Row[];
  history: CutHistory[];
  events: RecordedCut[];
}
export type ChildAssembly = Pick<
  Assembly,
  'branch' | 'assembly' | 'configuration' | 'files' | 'subassemblies' | 'assemblyCopies'
> & {
  linkedSheet?: boolean;
  parts: (Partial<Pick<Row, 'previous' | 'subassemblyCut' | 'containers'>> &
    Pick<
      Row,
      | 'key'
      | 'geometry'
      | 'revision'
      | 'material'
      | 'stockThickness'
      | 'included'
      | 'quantity'
      | 'cut'
      | 'grain'
      | 'grainAngle'
      | 'mode'
    >)[];
};
export interface Remote {
  children?: ChildAssembly[];
  head: string | null;
  needsReadme?: boolean;
  assembly?: Assembly;
  spreadsheetId?: string;
  spreadsheetUnlinked?: boolean;
  stepShared?: boolean;
  stepOutdated?: boolean;
  stepBytes?: number;
}
export const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const pick = <T, K extends keyof T>(obj: T, keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, obj[k]])) as Pick<T, K>;
const key = (r: Row) => JSON.stringify([r.id, r.revision]);
const byId = (a: Assembly) => new Map(a.parts.map((row) => [key(row), row]));
const layout = (a: Assembly) =>
  a.parts.map((r) => JSON.stringify([r.id, r.revision, r.key, r.geometry, [...r.placements].sort()])).sort();
export const compatible = (a: Assembly, b: Assembly) => equal(layout(a), layout(b));
export function snapshot(p: Project): Assembly {
  const s = p.gitSource!;
  const used = new Set([s.assembly, ...s.assemblyFiles]);
  const parts = p.parts.map((part) => {
    if (!part.git) throw new Error('Prepare this project from GitHub to share cuts.');
    const { key, geometry, files } = part.git;
    files.forEach((f) => used.add(f));
    return {
      ...pick(part, fields),
      id: part.id,
      revision: part.revision,
      key,
      geometry,
      files,
      // Store only the SolidWorks parent names needed to attribute a cut to a child.
      containers: s.subassemblies?.length
        ? part.instances?.map((i) => i.assemblyPath.split('/').slice(0, -1).join('/'))
        : undefined,
      placements: part.instances?.map((i) => i.id) ?? [],
      previous: part.previousCut?.cut ?? 0,
      prior: part.previousCut
        ? {
            ...pick(part.previousCut, ['commit', 'geometry', 'revision', 'material', 'cutDate']),
            method: part.previousCut.profile.method,
          }
        : undefined,
      mode: part.profileOptions ? taperMode(part) : '',
      reviewed: ready(part),
    };
  });
  // Geometry is stored separately from the tracking document.
  const history = (p.cutHistory ?? []).map((h) =>
    pick(h, [
      'id',
      'partId',
      'name',
      'revision',
      'cut',
      'required',
      'spare',
      'material',
      'at',
      'commit',
      'reason',
      'successorId',
      'mergedInto',
      'stockThickness',
      'cutDate',
    ])
  );
  const events = (p.cutEvents ?? []).map((e) =>
    pick(e, ['id', 'partId', 'name', 'revision', 'delta', 'at', 'material', 'by'])
  );
  return {
    ...pick(s, ['branch', 'assembly', 'configuration', 'subassemblies']),
    assemblyCopies: p.assemblyCopies,
    commit: s.preparedCommit,
    updatedAt: p.teamBase?.updatedAt ?? '',
    files: Object.fromEntries([...used].sort().map((f) => [f, s.files[f]])),
    parts,
    history,
    events,
    report: p.teamBase?.report,
  };
}
function union<T extends { id: string }>(first: T[], second: T[]) {
  const ids = new Set(first.map((e) => e.id));
  return [...first, ...second.filter((e) => !ids.has(e.id))];
}
const conflict = (name: string) =>
  new Error(
    'Both copies changed ' +
      name +
      '. Save a local copy, choose Stop sync, then reconnect to use the team’s version.'
  );
// Rebase local edits on a new head, retaining independent field changes.
// Cut operations have stable IDs, including when the server reply was lost.
export function merge(base: Assembly, local: Assembly, remote: Assembly): Assembly {
  if (!compatible(base, local) || !compatible(base, remote)) {
    if (equal({ ...local, updatedAt: '' }, { ...remote, updatedAt: '' })) return remote;
    if (equal(base, remote)) return local;
    if (equal(base, local) && base.commit === remote.commit) return remote;
    throw conflict('the CAD revision or material groups');
  }
  const original = byId(base),
    current = byId(remote);
  const known = new Set(base.events.map((e) => e.id)),
    received = new Set(remote.events.map((e) => e.id));
  const edits = local.events.filter((e) => !known.has(e.id));
  const parts = local.parts.map((row) => {
    const before = original.get(key(row))!,
      other = current.get(key(row))!;
    const out = { ...row };
    for (const field of [...fields, 'previous', 'mode'] as const) {
      if (field === 'cut' || field === 'subassemblyCut' || field === 'cutDate') continue;
      if (other[field] === before[field] || other[field] === row[field]) continue;
      if (row[field] !== before[field]) throw conflict(row.name + ' (' + field + ')');
      Object.assign(out, { [field]: other[field] });
    }
    if (!out.previous) out.prior = undefined;
    const ops = edits.filter((e) => e.partId === row.id && e.revision === row.revision);
    const delta = ops.reduce((n, e) => n + e.delta, 0);
    const inherited = row.subassemblyCut ?? 0,
      wasInherited = before.subassemblyCut ?? 0;
    out.subassemblyCut = inherited === wasInherited ? other.subassemblyCut : row.subassemblyCut;
    if (row.cut - before.cut === delta + inherited - wasInherited) {
      out.cut =
        other.cut -
        (other.subassemblyCut ?? 0) +
        (out.subassemblyCut ?? 0) +
        ops.reduce((n, e) => n + (received.has(e.id) ? 0 : e.delta), 0);
      out.cutDate = out.cut ? [row.cutDate, other.cutDate].sort().filter(Boolean).at(-1) : undefined;
    } else if (other.cut !== before.cut && other.cut !== row.cut) throw conflict(row.name + ' (count)');
    if (out.cut < 0 || out.cut > 100000) throw conflict(row.name + ' (count)');
    // A remote approval cannot approve a concurrent stock or profile change.
    const stock = (r: Row) => [r.material, r.stockThickness, r.grain, r.grainAngle, r.mode];
    if (
      !equal(stock(row), stock(other)) &&
      (!equal(stock(before), stock(row)) || !equal(stock(before), stock(other)))
    ) {
      if (
        (!equal(stock(out), stock(row)) && row.reviewed !== before.reviewed) ||
        (!equal(stock(out), stock(other)) && other.reviewed !== before.reviewed)
      )
        out.reviewed = false;
    }
    return out;
  });
  const copiesChanged = (a: Assembly) => (a.assemblyCopies ?? 1) !== (base.assemblyCopies ?? 1);
  if (copiesChanged(local) !== copiesChanged(remote)) {
    const unchanged = copiesChanged(local) ? remote : local;
    if (unchanged.parts.some((row) => original.get(key(row))!.quantity !== row.quantity))
      throw conflict('assembly copies and required quantities');
  }
  const assemblyCopies =
    local.assemblyCopies === base.assemblyCopies ? remote.assemblyCopies : local.assemblyCopies;
  if (
    local.assemblyCopies !== base.assemblyCopies &&
    remote.assemblyCopies !== base.assemblyCopies &&
    local.assemblyCopies !== remote.assemblyCopies
  )
    throw conflict('assembly copies');
  return {
    ...local,
    report: remote.report,
    assemblyCopies,
    parts,
    history: union(remote.history, local.history),
    events: union(remote.events, local.events),
  };
}

// Rebuild material allocations from verified local placements. Remote data
// never supplies geometry, URLs or an executable path.
export class PlacementMismatch extends Error {}
export function receive(project: Project, data: Assembly, priorModels = new Map<string, Project>()): Project {
  const s = project.gitSource!;
  if (
    data.branch !== s.branch ||
    data.assembly !== s.assembly ||
    (data.configuration || '') !== (s.configuration || '') ||
    !/^[a-f0-9]{40}$/.test(data.commit) ||
    !Array.isArray(data.events) ||
    !Array.isArray(data.history) ||
    !Array.isArray(data.parts) ||
    !data.parts.length ||
    data.parts.length > 1000
  )
    throw new Error('Invalid team assembly.');
  const pool = new Map(
    project.parts.flatMap((p) => (p.instances ?? []).map((i) => [i.id, { p, i }] as const))
  );
  const parts = data.parts.map((row) => {
    const instances = row.placements.map((id) => {
      const placement = pool.get(id);
      if (
        !placement ||
        placement.p.git?.key !== row.key ||
        placement.p.git.geometry !== row.geometry ||
        placement.p.revision !== row.revision
      )
        throw new PlacementMismatch(
          row.name + ' has different CAD or placements. Check for updates before syncing.'
        );
      pool.delete(id);
      return placement.i;
    });
    const part =
      project.parts.find(
        (p) =>
          p.git?.key === row.key &&
          p.git.geometry === row.geometry &&
          p.revision === row.revision &&
          p.id === row.id
      ) ??
      project.parts.find(
        (p) => p.git?.key === row.key && p.git.geometry === row.geometry && p.revision === row.revision
      );
    if (
      !part ||
      !instances.length ||
      typeof row.name !== 'string' ||
      (row.name !== part.name && !validLabel(row.name))
    )
      throw new Error('Cannot match shared part to this CAD revision.');
    // Only the choice of outline comes from GitHub. The verified CAD supplies
    // the geometry, and the team's review applies to that specific outline.
    const mode = row.mode;
    if (mode !== '' && mode !== 'side' && mode !== 'larger' && mode !== 'smaller')
      throw new Error('Invalid team profile for ' + row.name + '.');
    if (!!mode !== !!part.profileOptions)
      throw new PlacementMismatch(
        'The tapered profiles for ' + row.name + ' differ. Refresh the CAD and try again.'
      );
    const matched = mode ? selectTaperProfile(part, mode) : part;
    const next = { ...matched, ...pick(row, fields), id: row.id, instances, mesh: instances[0].mesh };
    if (!row.previous) next.previousCut = undefined;
    else if (row.previous !== next.previousCut?.cut || row.prior?.revision !== next.previousCut?.revision) {
      const prior = row.prior;
      const old =
        prior?.commit &&
        priorModels
          .get(prior.commit)
          ?.parts.find(
            (p) =>
              p.git?.key === row.key && p.git?.geometry === prior.geometry && p.revision === prior.revision
          );
      if (!prior || !old || !old.profile)
        throw new Error('Previous cuts need comparison on the originating project before joining.');
      const profile = [old.profile, ...Object.values(old.profileOptions ?? {})].find(
        (p) => p.method === prior.method
      );
      if (!profile) throw new Error('Unable to match the previous cut profile.');
      next.previousCut = { ...prior, profile, cut: row.previous, thickness: old.thickness };
    }
    if (!ready(next)) next.reviewed = false;
    else next.cadUpdated = false;
    return next;
  });
  if (pool.size)
    throw new PlacementMismatch('Shared placements differ from this CAD revision. Check for CAD updates.');
  const result = validateProject({
    ...project,
    assemblyCopies: data.assemblyCopies,
    parts,
    cutHistory: data.history,
    cutEvents: data.events,
    teamBase: data,
  });
  return result;
}
