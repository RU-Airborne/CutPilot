import { validLabel } from './partLabel';
import { ready, updatePart } from './model';
import { stockThickness, validThickness } from './stock';
import type { Part, Project, RecordedCut, SheetPart, SheetPartUpdate, SheetSnapshot } from './types';
export const sheetPartKey = (id: string, revision: string) => `${id.length}:${id}:${revision || ''}`;
function sheetPart(part: Part): SheetPart {
  return {
    id: part.id,
    name: part.name,
    revision: part.revision,
    material: part.material,
    grain: part.grain,
    grainAngle: part.grainAngle,
    stockThickness: stockThickness(part),
    quantity: part.quantity,
    spare: part.spare,
    cut: part.cut,
    cutDate: part.cutDate,
    reviewed: ready(part),
    notes: part.notes,
    subsystem: part.subsystem || part.assemblyPath.split('/').slice(1, -1).join(' / '),
    cadFile: part.cadFile || part.sourceName,
    cadUrl: part.cadUrl,
    pdfUrl: part.pdfUrl,
  };
}

// A new row starts with the count before its first queued delta. Keep that baseline
// when a second edit replaces the pending review, even if the first write is in flight.
function queuePart(
  updates: SheetPartUpdate[],
  part: Part,
  changes: { review?: boolean; notes?: boolean; name?: boolean; quantity?: boolean },
  allowCreate: boolean,
  id: string
): SheetPartUpdate[] {
  const previous = updates.find((u) => u.part.id === part.id && u.part.revision === part.revision);
  if (previous && !changes.review && !changes.notes && !changes.name && !changes.quantity) return updates;
  const row = sheetPart(part);
  if (previous) {
    row.cut = previous.part.cut;
    row.cutDate = previous.part.cutDate;
  }
  const reviewId = changes.review
    ? id
    : previous?.publishReview
      ? (previous.reviewId ?? previous.id)
      : undefined;
  const nameId = changes.name ? id : previous?.nameId;
  const commentId = changes.notes ? id : previous?.commentId;
  return [
    ...updates.filter((u) => u !== previous),
    {
      id,
      part: row,
      publishReview: !!reviewId,
      reviewId,
      commentId,
      nameId,
      quantityId: changes.quantity ? id : previous?.quantityId,
      allowCreate: previous?.allowCreate ?? allowCreate,
    },
  ];
}

// Seed a missing revision with its carried label and count. No edit receipts
// are sent here, so an existing row on another device always wins.
export function queueCarriedRows(project: Project, parts: Part[]) {
  let updates = project.pendingPartUpdates;
  if (!project.googleSheet) return updates;
  const existing = new Set([
    ...project.googleSheet.keys,
    ...project.parts.map((p) => sheetPartKey(p.id, p.revision)),
  ]);
  for (const part of parts) {
    if (
      !part.included ||
      (!part.customLabel && !part.cut) ||
      existing.has(sheetPartKey(part.id, part.revision))
    )
      continue;
    updates = queuePart(updates ?? [], part, {}, true, crypto.randomUUID());
  }
  return updates;
}

export function queueTrackerChanges(before: Project, after: Project, splitSource?: string): Project {
  if (!before.googleSheet || before === after) return after;
  const copiesChanged = (before.assemblyCopies ?? 1) !== (after.assemblyCopies ?? 1);
  const previous = new Map(before.parts.map((p) => [p.id, p]));
  let updates = after.pendingPartUpdates;
  for (const part of after.parts) {
    const old = previous.get(part.id);
    // Queue both halves together. The existing allocation keeps its log and PDF.
    if (splitSource && !old && part.included && part.allocationId === part.id) {
      updates = queuePart(updates ?? [], part, {}, true, crypto.randomUUID());
      continue;
    }
    if (!old || part === old || part.revision !== old.revision) continue;
    const branchStockChanged =
      before.googleSheet.assemblyKey &&
      (part.material !== old.material ||
        part.grain !== old.grain ||
        part.grainAngle !== old.grainAngle ||
        stockThickness(part) !== stockThickness(old));
    const review = !part.sourceStale && (ready(part) !== ready(old) || !!branchStockChanged),
      notes = part.notes !== old.notes,
      name = part.name !== old.name,
      quantity =
        (copiesChanged || part.id === splitSource) && !part.sourceStale && part.quantity !== old.quantity;
    if (!review && !notes && !name && !quantity) continue;
    const known = before.googleSheet.keys.includes(sheetPartKey(part.id, part.revision));
    if (!part.included && !known) continue;
    updates = queuePart(updates ?? [], part, { review, notes, name, quantity }, !known, crypto.randomUUID());
  }
  return updates === after.pendingPartUpdates ? after : { ...after, pendingPartUpdates: updates };
}

export function setCutCount(
  project: Project,
  id: string,
  count: number,
  eventId: string = crypto.randomUUID(),
  at = new Date().toISOString(),
  by?: string
): Project {
  const part = project.parts.find((p) => p.id === id);
  if (!part) return project;
  const next = updatePart(part, { cut: Math.max(part.subassemblyCut ?? 0, count) }),
    delta = next.cut - part.cut;
  if (!delta) return project;
  if (delta > 0) next.cutDate = at.slice(0, 10);
  if (!next.cut) next.cutDate = undefined;
  const event = { id: eventId, partId: id, revision: part.revision, delta, at, by };
  const cutEvents = [...(project.cutEvents ?? []), { ...event, name: part.name, material: part.material }];
  const known = project.googleSheet?.keys.includes(sheetPartKey(id, part.revision));
  const sync = !!project.googleSheet && (known || part.included);
  const updates =
    sync && !known
      ? queuePart(project.pendingPartUpdates ?? [], part, {}, true, eventId)
      : project.pendingPartUpdates;
  return {
    ...project,
    parts: project.parts.map((p) => (p.id === id ? next : p)),
    cutEvents,
    pendingPartUpdates: updates,
    pendingCuts: sync ? [...(project.pendingCuts ?? []), event] : (project.pendingCuts ?? []),
  };
}

function mergeCutEvents(project: Project, remote: RecordedCut[] | undefined) {
  const local = project.cutEvents;
  if (!remote?.length) return local;
  const partIds = new Set([
    ...project.parts.map((p) => p.id),
    ...(project.cutHistory?.map((h) => h.partId) ?? []),
  ]);
  const events = new Map(local?.map((e) => [e.id, e]));
  let changed = false;
  for (const cut of remote) {
    if (!partIds.has(cut.partId)) continue;
    const existing = events.get(cut.id);
    if (!existing) {
      events.set(cut.id, cut);
      changed = true;
    } else if (cut.by && !existing.by) {
      events.set(cut.id, { ...existing, by: cut.by });
      changed = true;
    }
  }
  return changed ? [...events.values()] : local;
}

export function applySheetSnapshot(project: Project, snapshot: SheetSnapshot, metadata = false): Project {
  const acknowledged = new Set(snapshot.acknowledged),
    pending = (project.pendingCuts || []).filter((e) => !acknowledged.has(e.id));
  const acknowledgedParts = new Set(snapshot.acknowledgedParts);
  let updates = project.pendingPartUpdates?.filter((u) => !acknowledgedParts.has(u.id));
  const dirtyReviews = new Set(
    updates?.filter((u) => u.publishReview).map((u) => sheetPartKey(u.part.id, u.part.revision))
  );
  const dirtyNames = new Set(
    updates?.filter((u) => u.nameId).map((u) => sheetPartKey(u.part.id, u.part.revision))
  );
  const dirtyQuantities = new Set(
    updates?.filter((u) => u.quantityId).map((u) => sheetPartKey(u.part.id, u.part.revision))
  );
  const dirtyComments = new Set(
    updates?.filter((u) => u.commentId).map((u) => sheetPartKey(u.part.id, u.part.revision))
  );
  const rows = new Map(snapshot.rows.map((r) => [sheetPartKey(r.partId!, r.revision || ''), r]));
  // Older linked workspaces changed copies locally without queuing Required.
  // Repair only the original one-set CAD count on the first background sync.
  const copies = project.assemblyCopies ?? 1;
  const checkCopies = !metadata && project.googleSheet && !project.googleSheet.copiesChecked && copies > 1;
  const parts = project.parts.map((part) => {
    const key = sheetPartKey(part.id, part.revision),
      row = rows.get(key);
    if (!row) return part;
    if (
      checkCopies &&
      part.included &&
      !part.sourceStale &&
      !dirtyQuantities.has(key) &&
      row.quantity !== undefined &&
      row.quantity === part.instances?.length &&
      row.quantity * copies === part.quantity
    )
      updates = queuePart(updates ?? [], part, { quantity: true }, false, crypto.randomUUID());
    const localDelta = pending
      .filter((e) => sheetPartKey(e.partId, e.revision) === key)
      .reduce((sum, e) => sum + e.delta, 0);
    const patch: Partial<typeof part> = { cut: (row.cut || 0) + localDelta };
    if (row.cutDate !== undefined && !localDelta) patch.cutDate = row.cutDate;
    const acceptMetadata = metadata && !dirtyReviews.has(key);
    if (snapshot.link.assemblyKey && !dirtyReviews.has(key) && !part.sourceStale) {
      if (row.material !== undefined) patch.material = row.material;
      if (row.grain !== undefined) patch.grain = row.grain;
    }
    if (acceptMetadata) {
      if (row.material !== undefined) patch.material = row.material;
      if (row.stockThickness !== undefined) patch.stockThickness = row.stockThickness;
      if (row.quantity !== undefined && !dirtyQuantities.has(key)) patch.quantity = row.quantity;
      if (row.spare !== undefined && row.spare !== (part.spare ?? 0)) patch.spare = row.spare;
      for (const field of ['subsystem', 'cadFile', 'cadUrl'] as const)
        if (row[field] !== undefined) patch[field] = row[field];
    }
    if (row.pdfUrl !== undefined) patch.pdfUrl = row.pdfUrl;
    if (row.name && validLabel(row.name) && !dirtyNames.has(key)) patch.name = row.name;
    if (row.notes !== undefined && !dirtyComments.has(key)) patch.notes = row.notes;
    // A live tracker stores totals, including any cuts already credited to a child.
    // Preserve that baseline so unlinking cannot count those pieces a second time.
    if (part.subassemblyCut)
      patch.subassemblyCut = Math.min(part.subassemblyCut, Math.max(0, patch.cut!)) || undefined;
    const next = updatePart(part, patch);
    // A teammate can release the same revision for cutting on this device only
    // when its local stock matches the material and thickness they reviewed.
    const sameStock =
      row.material === next.material &&
      row.stockThickness !== undefined &&
      row.stockThickness === stockThickness(next);
    if ((acceptMetadata || sameStock) && !dirtyReviews.has(key) && row.reviewed !== undefined) {
      next.reviewed =
        !next.previousCut &&
        !next.sourceStale &&
        row.reviewed &&
        !!next.profile &&
        !!next.material.trim() &&
        validThickness(stockThickness(next));
      if (next.reviewed) next.cadUpdated = false;
    }
    return next;
  });
  return {
    ...project,
    parts,
    pendingCuts: pending,
    pendingPartUpdates: updates,
    cutEvents: mergeCutEvents(project, snapshot.cuts),
    googleSheet: { ...snapshot.link, copiesChecked: true },
    trackerUrl: snapshot.link.url,
  };
}

// A repository owns one workbook. Local tab IDs and report baselines only apply
// to that workbook. Never carry them into a replacement, even on the same branch.
export function withRepositorySheet(project: Project, id?: string): Project {
  const keep = !!id && project.googleSheet?.spreadsheetId === id;
  if (project.teamSheetId === id && (keep || (!project.googleSheet && !project.trackerUrl))) return project;
  return {
    ...project,
    teamSheetId: id,
    googleSheet: keep ? project.googleSheet : undefined,
    trackerUrl: keep ? project.trackerUrl : undefined,
    reportSeed: project.teamSheetId === id ? project.reportSeed : undefined,
  };
}
