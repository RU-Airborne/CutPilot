import { partKey, updatePart } from './model';
import { stockThickness, validThickness } from './stock';
import type { GitSelection, Part, Project, TrackerRow } from './types';
import { shortId } from './shortId';
import { targetCount } from './quantities';

export const subsystem = (part: Part) =>
  part.subsystem || part.assemblyPath.split('/').slice(1, -1).join(' / ');
export const cutStatus = (part: Part) =>
  part.cut >= targetCount(part) ? 'Cut Successfully' : part.cut > 0 ? 'Partly Cut' : 'Uncut';

export function validWebLink(value: string) {
  try {
    const url = new URL(value);
    return (
      value.length <= 8192 && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

export function trackerSourceWarnings(current?: GitSelection, source?: GitSelection) {
  if (!source)
    return current
      ? [
          'This file has no branch information. Verify it belongs to ' +
            current.branch +
            ' before applying changes.',
        ]
      : [];
  if (
    !current ||
    current.repository.toLowerCase() !== source.repository.toLowerCase() ||
    current.branch !== source.branch ||
    current.assembly !== source.assembly ||
    (current.configuration || '') !== (source.configuration || '')
  ) {
    throw new Error(
      'This tracker belongs to ' +
        source.repository +
        ' · ' +
        source.branch +
        ' · ' +
        source.assembly +
        (source.configuration ? ' (' + source.configuration + ')' : '') +
        '. Open that branch and assembly to import it.'
    );
  }
  return [];
}

export interface TrackerChange {
  id: string;
  name: string;
  before: Part;
  after: Part;
}
export function previewTracker(
  project: Project,
  rows: TrackerRow[],
  useCompletedStatus = false,
  report = false
) {
  const warnings: string[] = [];
  const targets = new Map<string, TrackerRow[]>();
  let unmatched = 0;
  for (const row of rows) {
    // CutPilot IDs identify occurrences. Never fall back to a name if an ID is supplied.
    let matches = project.parts.filter((p) =>
      row.partId
        ? p.id === row.partId
        : partKey(row.name) === partKey(p.sourceName) || partKey(row.name) === partKey(p.name)
    );
    if (!row.partId && matches.length > 1 && row.material)
      matches = matches.filter((p) => p.material.trim().toLowerCase() === row.material!.trim().toLowerCase());
    if (!row.partId && matches.length > 1 && row.subsystem)
      matches = matches.filter(
        (p) => subsystem(p).trim().toLowerCase() === row.subsystem!.trim().toLowerCase()
      );
    if (matches.length !== 1) {
      unmatched++;
      warnings.push(
        `${row.name}: ${matches.length ? 'multiple assembly occurrences match; use a CutPilot ID' : 'no matching part'}.`
      );
      continue;
    }
    const id = matches[0].id;
    targets.set(id, [...(targets.get(id) || []), row]);
  }
  const changes: TrackerChange[] = [];
  for (const before of project.parts) {
    const candidates = targets.get(before.id);
    if (!candidates) continue;
    if (candidates.length !== 1) {
      warnings.push(`${before.name}: multiple tracker rows match; left unchanged.`);
      continue;
    }
    const row = candidates[0];
    if ((row.revision || '').trim() !== before.revision.trim()) {
      warnings.push(
        `${before.name}: revision ${shortId(row.revision || '(blank)')} differs from ${shortId(before.revision || '(blank)')}; left unchanged.`
      );
      continue;
    }
    if (
      !report &&
      row.material &&
      before.material &&
      row.material.trim().toLowerCase() !== before.material.trim().toLowerCase()
    ) {
      warnings.push(
        `${before.name}: material differs; left unchanged. Use Import BOM to change material first.`
      );
      continue;
    }
    if (
      row.stockThickness !== undefined &&
      (!validThickness(row.stockThickness) ||
        (!report && Math.abs(row.stockThickness - (stockThickness(before) ?? 0)) > 0.001))
    ) {
      warnings.push(
        `${before.name}: sheet thickness differs; left unchanged. Use Import BOM to change stock first.`
      );
      continue;
    }
    const quantity = row.quantity ?? before.quantity,
      spare = row.spare ?? before.spare ?? 0;
    const fromStatus =
      useCompletedStatus && row.cut === undefined && row.cutStatus?.toLowerCase() === 'cut successfully';
    const cut = row.cut ?? (fromStatus ? Math.max(before.cut, quantity) : before.cut);
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100000 ||
      !Number.isInteger(spare) ||
      spare < 0 ||
      quantity + spare > 100000 ||
      !Number.isInteger(cut) ||
      cut < 0 ||
      cut > 100000
    ) {
      warnings.push(`${before.name}: invalid cutting quantity; left unchanged.`);
      continue;
    }
    const patch: Partial<Part> = { quantity, cut };
    if (report && row.grain !== undefined && row.grain !== before.grain) patch.grain = row.grain;
    if (report && row.stockThickness !== undefined && row.stockThickness !== stockThickness(before))
      patch.stockThickness = row.stockThickness;
    if (row.spare !== undefined && spare !== (before.spare ?? 0)) patch.spare = spare;
    if (row.material && row.material !== before.material) patch.material = row.material;
    if (row.pdfUrl !== undefined) {
      if (!validWebLink(row.pdfUrl)) {
        warnings.push(`${before.name}: invalid PDF link; left unchanged.`);
        continue;
      }
      patch.pdfUrl = row.pdfUrl;
    }
    if (row.notes !== undefined) patch.notes = row.notes;
    for (const field of ['subsystem', 'cadFile', 'cutDate'] as const)
      if (row[field] !== undefined) patch[field] = row[field];
    if (row.cadUrl !== undefined) {
      if (validWebLink(row.cadUrl)) patch.cadUrl = row.cadUrl;
      else warnings.push(`${before.name}: invalid CAD link ignored.`);
    }
    const after = updatePart(before, patch);
    if (row.reviewed !== undefined)
      after.reviewed =
        !after.sourceStale &&
        row.reviewed &&
        !!after.profile &&
        !!after.material.trim() &&
        validThickness(stockThickness(after));
    if (row.reviewed === true && after.reviewed) after.cadUpdated = false;
    if (
      Object.entries(patch).some(([k, v]) => before[k as keyof Part] !== v) ||
      before.reviewed !== after.reviewed
    )
      changes.push({ id: before.id, name: before.name, before, after });
  }
  const changed = new Map(changes.map((c) => [c.id, c.after]));
  return {
    project: { ...project, parts: project.parts.map((p) => changed.get(p.id) || p) },
    changes,
    unmatched,
    warnings,
  };
}
