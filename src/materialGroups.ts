import type { CutHistory, Part, Project } from './types';
import { stockThickness } from './stock';

/** Old projects predate splitOrigin. Recover only explicit allocations of the same body. */
export function sameMaterialFamily(a: Part, b: Part): boolean {
  if (a.splitOrigin && b.splitOrigin) return a.splitOrigin === b.splitOrigin;
  if (!a.allocationId || !b.allocationId) return false;
  if (a.git || b.git)
    return !!a.git && !!b.git && a.git.key === b.git.key && a.git.geometry === b.git.geometry;
  return (
    a.sourceName === b.sourceName &&
    a.assemblyPath === b.assemblyPath &&
    a.thickness === b.thickness &&
    (a.geometryKey && b.geometryKey
      ? a.geometryKey === b.geometryKey
      : !!a.profile && JSON.stringify(a.profile) === JSON.stringify(b.profile))
  );
}

export function materialSiblings(project: Project, part: Part): Part[] {
  return project.parts.filter(
    (p) => p.id !== part.id && sameMaterialFamily(part, p) && p.revision === part.revision
  );
}

export function compatibleCutStock(a: Part, b: Part): boolean {
  const x = stockThickness(a),
    y = stockThickness(b);
  const angle = (((a.grainAngle - b.grainAngle) % 180) + 180) % 180;
  const grain = a.grain === b.grain && (a.grain === 'free' || Math.min(angle, 180 - angle) < 0.000001);
  return (
    a.material.trim().toLowerCase() === b.material.trim().toLowerCase() &&
    x !== null &&
    y !== null &&
    Math.abs(x - y) < 0.001 &&
    grain
  );
}

/** Shared by the preview and commit so stock and grain checks always agree. */
export function mergeTotals(groups: Part[], keep: Part) {
  const compatible = groups.filter((p) => compatibleCutStock(keep, p));
  const cut = compatible.reduce((sum, p) => sum + p.cut, 0);
  return {
    quantity: groups.reduce((sum, p) => sum + p.quantity, 0),
    spare: keep.spare ?? 0,
    compatible,
    cut,
    archived: groups.reduce((sum, p) => sum + p.cut, 0) - cut,
  };
}

export function mergeMaterialGroups(
  project: Project,
  ids: string[],
  keepId: string,
  newId: string = crypto.randomUUID(),
  at = new Date().toISOString()
): Project {
  const selected = new Set(ids),
    groups = project.parts.filter((p) => selected.has(p.id)),
    keep = groups.find((p) => p.id === keepId);
  if (!keep || groups.length < 2 || selected.size !== ids.length || groups.length !== ids.length)
    throw new Error('Choose at least two material groups and the stock to keep.');
  if (project.parts.some((p) => p.id === newId)) throw new Error('This material group already exists.');
  if (
    (project.gitSource && project.gitSource.commit !== project.gitSource.preparedCommit) ||
    groups.some((p) => p.sourceStale)
  )
    throw new Error('Wait for the CAD update before merging material groups.');
  if (groups.some((p) => p.previousCut))
    throw new Error('Compare previous cuts before merging material groups.');
  if (groups.some((p) => !sameMaterialFamily(keep, p) || p.revision !== keep.revision))
    throw new Error('Only material groups from the same part and revision can be merged.');
  const instances = groups.flatMap((p) => p.instances || []);
  if (
    groups.some((p) => !p.instances?.length) ||
    new Set(instances.map((i) => i.id)).size !== instances.length
  )
    throw new Error('These material groups have missing or overlapping assembly occurrences.');
  const { quantity, spare, compatible, cut } = mergeTotals(groups, keep);
  if (quantity + spare > 100000 || cut > 100000)
    throw new Error('The merged group exceeds the quantity limit of 100,000.');
  const history: CutHistory[] = groups.map((p) => ({
    id: `merge:${newId}:${p.id}`,
    partId: p.id,
    name: p.name,
    revision: p.revision,
    cut: p.cut,
    required: p.quantity,
    spare: p.spare ?? 0,
    material: p.material,
    stockThickness: stockThickness(p),
    at,
    commit: project.gitSource?.commit,
    reason: 'merged',
    mergedInto: newId,
    pdfUrl: p.pdfUrl,
    cutDate: p.cutDate,
  }));
  if ((project.cutHistory?.length ?? 0) + history.length > 100000)
    throw new Error('The project has reached its history limit.');
  const family = [keep, ...materialSiblings(project, keep)],
    relatives = new Set(family.map((p) => p.id));
  const splitOrigin =
    keep.splitOrigin || family.find((p) => p.splitOrigin)?.splitOrigin || family.map((p) => p.id).sort()[0];
  const merged: Part = {
    ...keep,
    id: newId,
    allocationId: newId,
    splitOrigin,
    instances,
    mesh: instances[0].mesh,
    quantity,
    cut,
    subassemblyCut: compatible.reduce((sum, p) => sum + (p.subassemblyCut ?? 0), 0) || undefined,
    cutDate: cut
      ? compatible
          .map((p) => p.cutDate || '')
          .sort()
          .at(-1) || undefined
      : undefined,
    reviewed: false,
    cadUpdated: groups.some((p) => p.cadUpdated),
    pdfUrl: undefined,
  };
  const first = project.parts.findIndex((p) => selected.has(p.id));
  return {
    ...project,
    parts: project.parts.flatMap((p, index) =>
      index === first ? [merged] : selected.has(p.id) ? [] : [relatives.has(p.id) ? { ...p, splitOrigin } : p]
    ),
    cutHistory: [...(project.cutHistory || []), ...history],
  };
}
