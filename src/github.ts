import { queueCarriedRows } from './sheets';
import { sameCut } from './cutComparison';
import { selectTaperProfile, taperMode, teamTaperMode } from './taper';
import type { CutHistory, GitSnapshot, Part, Project } from './types';
import { spareCount } from './quantities';
import { stockThickness } from './stock';

export const sourceIdentity = (project: Project) =>
  project.gitSource
    ? JSON.stringify([
        project.importedAt,
        project.gitSource.repository.toLowerCase(),
        project.gitSource.branch,
        project.gitSource.assembly,
        project.gitSource.configuration || '',
      ])
    : '';
export const assemblyPending = (project: Project) =>
  !!project.gitSource && project.gitSource.preparedCommit !== project.gitSource.commit;
export const needsPreparation = (project: Project) =>
  assemblyPending(project) || project.parts.some((p) => p.sourceStale);

function archive(part: Part, commit: string, at: string, reason: CutHistory['reason']): CutHistory {
  return {
    id: `${part.id}@${part.revision}@${commit}`,
    partId: part.id,
    name: part.name,
    revision: part.revision,
    cut: part.cut,
    required: part.quantity,
    spare: spareCount(part),
    material: part.material,
    stockThickness: stockThickness(part),
    at,
    commit,
    reason,
    pdfUrl: part.pdfUrl,
    cutDate: part.cutDate,
  };
}
function addHistory(project: Project, entries: CutHistory[]) {
  const ids = new Set(project.cutHistory?.map((h) => h.id));
  return [...(project.cutHistory || []), ...entries.filter((h) => !ids.has(h.id))];
}
function recordHeads(project: Project, snapshot: GitSnapshot) {
  const saved = project.recordedCommits ?? [],
    seen = new Set(saved.map((c) => c.sha));
  const added = [];
  for (const head of [project.gitSource?.head, snapshot.head]) {
    if (head && !seen.has(head.sha)) {
      added.push(head);
      seen.add(head.sha);
    }
  }
  return added.length ? [...saved, ...added] : project.recordedCommits;
}

/** Keep the loaded revision editable until replacement geometry arrives. */
export function applyGitSnapshot(project: Project, snapshot: GitSnapshot): Project {
  const source = project.gitSource;
  if (!source) return project;
  const missing = !snapshot.files[source.assembly];
  const changed = (files: string[]) => files.some((file) => source.files[file] !== snapshot.files[file]);
  const affected = new Set(project.parts.filter((p) => p.git && changed(p.git.files)).map((p) => p.git!.key));
  const relevant = missing || changed(source.assemblyFiles) || affected.size > 0;
  const parts = project.parts.map((part) => {
    if (!part.git || (!missing && !affected.has(part.git.key))) return part;
    return { ...part, sourceStale: true, cadUpdated: true, reviewed: false, pdfUrl: undefined };
  });
  return {
    ...project,
    parts,
    recordedCommits: recordHeads(project, snapshot),
    gitSource: {
      ...source,
      ...snapshot,
      head: snapshot.head,
      preparedCommit: relevant || needsPreparation(project) ? source.preparedCommit : snapshot.commit,
    },
  };
}

const retained = [
  'name',
  'customLabel',
  'material',
  'stockThickness',
  'grain',
  'grainAngle',
  'notes',
  'included',
  'spare',
  'spareOverride',
  'subsystem',
  'splitOrigin',
] as const;
/** Apply fresh geometry to the latest workspace, retaining concurrent edits and stock allocations. */
export function reconcileGitProject(current: Project, prepared: Project): Project {
  const link = current.gitSource,
    next = prepared.gitSource;
  if (
    !link ||
    !next ||
    link.repository.toLowerCase() !== next.repository.toLowerCase() ||
    link.branch !== next.branch ||
    link.assembly !== next.assembly ||
    link.commit !== next.commit
  )
    return current;
  const copies = current.assemblyCopies ?? 1;
  const history: CutHistory[] = [],
    consumed = new Set<string>(),
    parts: Part[] = [];
  const teamMode = teamTaperMode(current);
  for (const raw of prepared.parts) {
    const fresh = teamMode ? selectTaperProfile(raw, teamMode) : raw;
    const exact = current.parts.filter(
      (old) => old.git?.key === fresh.git?.key && old.git?.geometry === fresh.git?.geometry
    );
    const bySource = current.parts.filter((old) => old.git?.key === fresh.git?.key);
    // With a single definition, keep its stock selections when its outline changes.
    const singleBody =
      new Set(bySource.map((p) => p.git?.geometry)).size === 1 &&
      prepared.parts.filter((p) => p.git?.key === fresh.git?.key).length === 1;
    const candidates = exact.length ? exact : singleBody ? bySource : [];
    const placements = fresh.instances || [];
    let remaining = [...placements];
    for (const [index, old] of candidates.entries()) {
      const last = index === candidates.length - 1;
      const oldIds = new Set(old.instances?.map((i) => i.id));
      // Stable occurrence names keep material splits intact. New occurrences go
      // to the original group; ambiguous changed bodies require a new allocation.
      let own = remaining.filter((i) => oldIds.has(i.id));
      if (!exact.length && candidates.length > 1) {
        const counts = new Map<string, number>();
        for (const i of old.instances || [])
          counts.set(i.assemblyPath, (counts.get(i.assemblyPath) || 0) + 1);
        own = remaining.filter((i) => {
          const count = counts.get(i.assemblyPath) || 0;
          if (count) counts.set(i.assemblyPath, count - 1);
          return count > 0;
        });
      }
      if (candidates.length === 1) own = remaining;
      else if (last && remaining.length === own.length) own = remaining;
      if (!own.length) continue;
      remaining = remaining.filter((i) => !own.some((v) => v.id === i.id));
      consumed.add(old.id);
      const unchanged = old.git?.fingerprint === fresh.git?.fingerprint;
      const equivalent = sameCut(old, fresh);
      const same =
        unchanged &&
        (equivalent || (!old.profile && !fresh.profile && old.git?.geometry === fresh.git?.geometry));
      const carry = same || equivalent;
      const previousCut =
        carry || !old.cut
          ? old.previousCut
          : old.profile && fresh.profile
            ? {
                commit: link.preparedCommit,
                geometry: old.git?.geometry,
                profile: old.profile,
                cut: old.cut,
                revision: old.revision,
                thickness: old.thickness,
                material: old.material,
                cutDate: old.cutDate,
              }
            : undefined;
      // A teammate opening this revision for the first time gets fresh.id.
      // Keep custom allocation IDs, and link the prior part's history if its
      // geometry-derived native ID changes.
      const id = old.allocationId || candidates.length > 1 ? old.id : fresh.id;
      if (!same || id !== old.id)
        history.push({
          ...archive(old, next.commit, next.checkedAt, 'updated'),
          successorId: id === old.id ? undefined : id,
        });
      const metadata = Object.fromEntries(retained.map((k) => [k, old[k]]));
      const quantity =
        old.quantity === (old.instances?.length || 1) * copies ? own.length * copies : old.quantity;
      const matched =
        current.teamBase && old.profileOptions ? selectTaperProfile(fresh, taperMode(old)) : fresh;
      parts.push({
        ...matched,
        ...metadata,
        id,
        allocationId: old.allocationId,
        instances: own,
        mesh: own[0].mesh,
        quantity,
        spare: old.spareOverride ? old.spare : (current.defaultSpare ?? 0),
        cadUpdated: !same || old.cadUpdated,
        reviewed: same ? old.reviewed : false,
        previousCut,
        subassemblyCut: carry ? old.subassemblyCut : undefined,
        cut: carry ? old.cut : 0,
        cutDate: carry ? old.cutDate : undefined,
        pdfUrl: same ? old.pdfUrl : undefined,
        sourceStale: false,
      });
    }
    if (remaining.length) {
      let id = fresh.id;
      if (parts.some((p) => p.id === id)) id += '-new';
      parts.push({
        ...fresh,
        id,
        instances: remaining,
        mesh: remaining[0].mesh,
        quantity: remaining.length * copies,
        spare: current.defaultSpare ?? 0,
        sourceStale: false,
        cadUpdated: bySource.length > 0,
      });
    }
  }
  for (const old of current.parts) {
    if (consumed.has(old.id)) continue;
    // A partial import cannot establish that an absent component was removed.
    if (prepared.partialImport && old.git && !prepared.parts.some((p) => p.git?.key === old.git?.key)) {
      parts.push({ ...old, sourceStale: true, reviewed: false, pdfUrl: undefined });
    } else history.push(archive(old, next.commit, next.checkedAt, 'removed'));
  }
  if (parts.some((p) => p.quantity + spareCount(p) > 100000))
    throw new Error('Reduce assembly copies or spares before refreshing. A part exceeds 100,000 pieces.');
  return {
    ...current,
    parts,
    pendingPartUpdates: queueCarriedRows(current, parts),
    displayMeshVersion: prepared.displayMeshVersion,
    sourceWarnings: prepared.sourceWarnings,
    exportBlocked: prepared.exportBlocked,
    partialImport: prepared.partialImport,
    gitSource: { ...next, autoUpdate: link.autoUpdate },
    cutHistory: addHistory(current, history),
    recordedCommits: recordHeads(current, next),
  };
}
