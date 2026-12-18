import { withMaterials } from './materials';
import { equal, merge, receive, snapshot, type Assembly } from './production';
import { previewTracker } from './tracker';
import { setCutCount } from './sheets';
import { stockThickness } from './stock';
import type { Bridge, Project, TrackerRow } from './types';

type Report = Awaited<ReturnType<Bridge['googleReport']>>;
type Entry = {
  partId: string;
  revision: string;
  name: string;
  material: string;
  grain?: TrackerRow['grain'];
  stockThickness?: number;
  quantity: number;
  spare: number;
  cut: number;
  notes: string;
};
export type ReportState = { id: string; rows: Entry[] };

const identity = (r: Report) =>
  JSON.stringify([
    r.spreadsheetId,
    r.url.split('#gid=')[1],
    ...(r.assemblyKey ? [r.assemblyKey] : []),
    r.publication,
  ]);
const key = (row: Entry) => JSON.stringify([row.partId, row.revision]);

// Keep the published values until the first automatic read, even if the
// spreadsheet is edited immediately after publishing.
export function reportSeed(project: Project, result: Report): ReportState {
  return {
    id: identity(result),
    rows: project.parts
      .filter((p) => p.included)
      .map((p) => ({
        partId: p.id,
        revision: p.revision,
        name: p.name,
        quantity: p.quantity,
        material: p.material,
        ...(result.assemblyKey ? { grain: p.grain } : {}),
        stockThickness: stockThickness(p) ?? undefined,
        spare: p.spare ?? 0,
        cut: p.cut,
        notes: p.notes ?? '',
      })),
  };
}

function observation(project: Project, report: Report): ReportState {
  // The formatted tracker retains prior revisions and excluded parts for history.
  const rows = report.formatted
    ? report.rows!.filter((r) =>
        project.parts.some((p) => p.included && p.id === r.partId && p.revision === r.revision)
      )
    : report.rows!;
  if (
    rows.length !== project.parts.filter((p) => p.included).length ||
    rows.length > 1000 ||
    rows.some((r) => !r.partId || !r.revision || !project.parts.some((p) => p.included && p.id === r.partId))
  )
    throw new Error('The report contains unknown parts. Preview edits or publish the current model.');
  const { warnings } = previewTracker(project, rows, false, true);
  if (warnings.length) throw new Error(warnings[0]);
  const values = rows.map((r) => ({
    partId: r.partId!,
    revision: r.revision!,
    name: r.name,
    quantity: r.quantity!,
    material: r.material ?? '',
    ...(r.grain ? { grain: r.grain } : {}),
    stockThickness: r.stockThickness,
    spare: r.spare!,
    cut: r.cut!,
    notes: r.notes ?? '',
  }));
  // All watchers must serialize the same ordering, regardless of OS language.
  values.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return { id: identity(report), rows: values };
}

// Only cells edited since the last read belong to Sheets. In particular, an
// old count in an otherwise updated report must never undo a newer Git cut.
function editedRows(team: Project, state: ReportState, checkConflicts: boolean) {
  const prev = [team.teamBase?.report, team.reportSeed].find((r) => r?.id === state.id);
  const seen = new Map(prev?.rows.map((r) => [key(r), r]));
  const edits: TrackerRow[] = [];
  for (const row of state.rows) {
    const last = seen.get(key(row));
    if (!last) {
      if (prev) throw new Error('The report part IDs changed. Republish the current model.');
      continue;
    }
    if (equal(last, row)) continue;
    const part = team.parts.find((p) => p.id === row.partId && p.revision === row.revision)!;
    if (row.name !== last.name)
      throw new Error(part.name + ': restore the original part label in Google Sheets.');
    const edit: TrackerRow = {
      partId: row.partId,
      revision: row.revision,
      name: part.name,
    };
    const values = {
      ...part,
      stockThickness: stockThickness(part) ?? undefined,
      notes: part.notes ?? '',
      spare: part.spare ?? 0,
    };
    for (const field of [
      'material',
      'grain',
      'stockThickness',
      'notes',
      'quantity',
      'spare',
      'cut',
    ] as const) {
      // Older reports did not track grain. Start observing without overwriting newer CAD choices.
      if (field === 'grain' && last.grain === undefined) continue;
      if (row[field] === last[field] || row[field] === values[field]) continue;
      if (row[field] === undefined || (field === 'material' && !row.material.trim()))
        throw new Error(part.name + ': material and thickness cannot be cleared in Google Sheets.');
      if (checkConflicts && values[field] !== last[field])
        throw new Error(
          part.name +
            ': both the tracker and Sheets changed ' +
            field +
            '. Preview edits to accept Sheets, or publish the tracker to keep its values.'
        );
      Object.assign(edit, { [field]: row[field] });
    }
    if (edit.cut !== undefined && edit.cut < (part.subassemblyCut ?? 0))
      throw new Error(part.name + ': the count is below the cuts inherited from subassemblies.');
    edits.push(edit);
  }
  return edits;
}
export function reportPreview(project: Project, report: Report) {
  const state = observation(project, report);
  const edits = editedRows(project, state, false);
  const tracked = project.teamBase?.report?.id === state.id || project.reportSeed?.id === state.id;
  return previewTracker(project, tracked ? edits : state.rows, false, true);
}
function applyReport(team: Project, state: ReportState, local: Project): Project {
  const edits = editedRows(team, state, true);
  const preview = previewTracker(team, edits, false, true);
  const localParts = new Map(local.parts.map((p) => [p.id, p]));
  for (const { id, before, after } of preview.changes) {
    if (
      before.cut !== after.cut &&
      localParts.get(id)?.cut !== local.teamBase?.parts.find((p) => p.id === id)?.cut
    )
      throw new Error(before.name + ': sync the pending local cut before applying the spreadsheet count.');
  }
  if (preview.warnings.length) throw new Error(preview.warnings[0]);
  const before = new Map(preview.changes.map((c) => [c.id, c.before.cut]));
  let next = {
    ...preview.project,
    parts: preview.project.parts.map((p) => (before.has(p.id) ? { ...p, cut: before.get(p.id)! } : p)),
  };
  for (const { id, before, after } of preview.changes) {
    if (after.cut !== before.cut)
      next = setCutCount(next, id, after.cut, crypto.randomUUID(), undefined, 'Google Sheets');
  }
  return next;
}

async function readReport(api: Bridge, project: Project) {
  const { repository, branch, assembly, configuration } = project.gitSource!;
  const report = await api.googleReport(
    project.teamSheetId!,
    withMaterials({
      gitSource: { repository, branch, assembly, configuration },
      teamBase: true as const,
    }),
    'watch'
  );
  if (report.spreadsheetId !== project.teamSheetId) throw new Error('The team spreadsheet changed.');
  return report.rows ? report : undefined;
}

// Commit the observed cells and matching cut events together, against a
// checked Git head. Two watchers cannot acknowledge the same edit twice.
export async function syncReport(api: Bridge, project: Project, current: () => boolean) {
  const source = project.gitSource!,
    base = project.teamBase!;
  for (let attempt = 0; attempt < 4; attempt++) {
    let report = await readReport(api, project);
    if (!current()) return;
    if (!report) return { message: 'Publish a report for this branch and model to start automatic imports.' };
    const state = observation(project, report);
    if (equal(state, base.report) && !attempt) return { message: '' };
    const remote = await api.productionRead(source);
    if (!current()) return;
    const other = remote.assembly;
    if (!other || remote.spreadsheetId !== project.teamSheetId)
      throw new Error('Check the team spreadsheet and assembly before importing edits.');
    if (other.commit !== source.preparedCommit)
      throw new Error('Sync the current CAD revision before importing spreadsheet edits.');
    // A faster watcher may have seen a more recent edit while we were reading.
    if (!equal(other.report, base.report) && !equal(other.report, state)) {
      report = await readReport(api, project);
      if (!current() || !report) return;
    }
    const team = receive(project, other);
    const verified = observation(team, report);
    if (equal(other.report, verified)) {
      merge(base, snapshot(project), other);
      return { message: '', team: other };
    }
    // An existing report can predate automatic imports. There is no reliable
    // way to tell which side changed until their starting values agree.
    if (
      other.report?.id !== verified.id &&
      team.reportSeed?.id !== verified.id &&
      previewTracker(team, verified.rows, false, true).changes.length
    ) {
      return {
        message:
          'The existing report differs from GitHub. Preview edits to accept Sheets, or publish the tracker to establish the starting values.',
      };
    }
    const updated = applyReport(team, verified, project);
    const next: Assembly = { ...snapshot(updated), report: verified, updatedAt: new Date().toISOString() };
    // Check for local conflicts before publishing. Only spreadsheet changes
    // go to GitHub here. Local edits keep their own five-minute schedule.
    merge(base, snapshot(project), next);
    if (!current()) return;
    const write = await api.productionWrite(source, remote.head, next, project.teamSheetId, false);
    if (write.conflict) continue;
    return { message: '', team: next };
  }
  throw new Error('Team changes are arriving quickly. Google Sheets will retry automatically.');
}
