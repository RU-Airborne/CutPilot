import type { BomRow, CutEvent, GitCommit, Mesh, Part, Project, SheetBasis } from './types';
import { stockThickness, validThickness } from './stock';
import { spareCount, targetCount } from './quantities';
export function status(p: Part) {
  if (!p.included) return 'excluded';
  if (p.cut >= targetCount(p)) return 'complete';
  if (p.cut > 0) return 'partial';
  if (!ready(p)) return 'review';
  return 'pending';
}
export function ready(p: Part) {
  return (
    !p.previousCut &&
    !p.sourceStale &&
    p.included &&
    p.reviewed &&
    !!p.profile &&
    !!p.material.trim() &&
    validThickness(stockThickness(p))
  );
}
export function cadReadyForReview(part: Part, waitingForCad = false) {
  return (
    !!part.cadUpdated &&
    !waitingForCad &&
    !part.sourceStale &&
    part.included &&
    !!part.profile &&
    !part.reviewed
  );
}
export function occurrenceStatus(part: Part, index: number, count: number) {
  const overall = status(part);
  if (count === 1 || overall === 'excluded' || overall === 'complete') return overall;
  if (index < part.cut) return 'complete';
  return ready(part) ? 'pending' : 'review';
}
export function progress(parts: Part[]) {
  const active = parts.filter((p) => p.included);
  return {
    total: active.reduce((a, p) => a + targetCount(p), 0),
    required: active.reduce((a, p) => a + p.quantity, 0),
    spare: active.reduce((a, p) => a + spareCount(p), 0),
    cut: active.reduce((a, p) => a + p.cut, 0),
    remaining: active.reduce((a, p) => a + Math.max(0, targetCount(p) - p.cut), 0),
    review: active.filter((p) => !ready(p)).length,
  };
}
export function progressSegments(parts: Part[]) {
  const segments = { cut: 0, reviewed: 0, partial: 0, remaining: 0 };
  for (const part of parts.filter((p) => p.included)) {
    const target = targetCount(part),
      cut = Math.min(part.cut, target),
      remaining = target - cut;
    segments.cut += cut;
    if (part.cut > 0) segments.partial += remaining;
    else if (ready(part)) segments.reviewed += remaining;
    else segments.remaining += remaining;
  }
  return segments;
}
export function updatePart(p: Part, patch: Partial<Part>): Part {
  const next = { ...p, ...patch };
  if (p.sourceStale || next.previousCut) next.reviewed = false;
  if (patch.name !== undefined && patch.name !== p.name) next.customLabel = true;
  next.quantity = Math.max(1, Math.min(100000, Math.floor(Number(next.quantity) || 1)));
  next.cut = Math.max(0, Math.min(100000, Math.floor(Number(next.cut) || 0)));
  next.spare = Math.max(0, Math.min(100000 - next.quantity, Math.floor(Number(next.spare) || 0)));
  if (patch.spare !== undefined) next.spareOverride = patch.spareOverride ?? true;
  if (patch.revision !== undefined && patch.revision !== p.revision) {
    next.cut = 0;
    next.cutDate = undefined;
    next.subassemblyCut = undefined;
  }
  if (next.subassemblyCut && next.cut < next.subassemblyCut) next.cut = next.subassemblyCut;
  next.grainAngle = Number.isFinite(Number(next.grainAngle)) ? Number(next.grainAngle) : 0;
  if (
    patch.stockThickness !== undefined &&
    patch.stockThickness !== null &&
    !validThickness(patch.stockThickness)
  )
    next.stockThickness = p.stockThickness;
  if (
    ['material', 'revision', 'grain', 'grainAngle', 'stockThickness'].some(
      (field) => field in patch && next[field as keyof Part] !== p[field as keyof Part]
    )
  )
    next.reviewed = false;
  if (patch.reviewed === true && ready(next)) next.cadUpdated = false;
  return next;
}
// Only repair CutPilot's generated numbered suffix. A real Â in a CAD name is valid.
function repairPartLabel(name: string) {
  return name.replace(/ (?:Ãƒâ€šÃ‚|Ã[‚\u0082])?Â· (?=(?:body )?[1-9]\d*$)/u, ' · ');
}
export const partKey = (s: string) =>
  repairPartLabel(
    s
      .replace(/\\/g, '/')
      .split('/')
      .pop()!
      .replace(/\.(sldprt|step|stp)$/i, '')
      .trim()
  ).toLowerCase();
const key = partKey;
export function mergeBom(project: Project, rows: BomRow[]) {
  let matched = 0;
  const warnings: string[] = [];
  const parts = project.parts.map((p) => {
    const names = [p.sourceName, p.name, ...(p.sourceNames || [])].map(key);
    const candidates = rows.filter((r) => names.includes(key(r.name)));
    if (candidates.length !== 1) {
      if (candidates.length > 1) warnings.push(`Multiple BOM rows match ${p.name}; left unchanged.`);
      return p;
    }
    const row = candidates[0];
    matched++;
    // A BOM quantity is the total for a definition, not a multiplier per occurrence.
    const occurrences = project.parts.filter((q) => key(q.sourceName) === key(p.sourceName)).length;
    const patch: Partial<Part> = {};
    if (row.material !== undefined) patch.material = row.material;
    if (row.stockThickness !== undefined) patch.stockThickness = row.stockThickness;
    if (row.revision !== undefined && !p.git) patch.revision = row.revision;
    if (row.grain !== undefined) patch.grain = row.grain;
    if (row.pdfUrl !== undefined) patch.pdfUrl = row.pdfUrl;
    if (row.quantity !== undefined && occurrences === 1) patch.quantity = row.quantity;
    if (row.quantity !== undefined && occurrences > 1)
      warnings.push(`${p.name}: kept assembly occurrence quantities; BOM total is ${row.quantity}.`);
    return updatePart(p, patch);
  });
  return { project: { ...project, parts }, matched, warnings: [...new Set(warnings)] };
}
export function validateProject(value: unknown): Project {
  const p = value as Project;
  if (!p || p.version !== 1 || typeof p.name !== 'string' || !Array.isArray(p.parts) || p.parts.length > 1000)
    throw new Error('This is not a supported CutPilot project.');
  if (p.partialImport !== undefined && typeof p.partialImport !== 'boolean')
    throw new Error('Invalid partial import state.');
  if (p.exportBlocked !== undefined && typeof p.exportBlocked !== 'boolean')
    throw new Error('Invalid export state.');
  if (
    p.sourceWarnings !== undefined &&
    (!Array.isArray(p.sourceWarnings) ||
      p.sourceWarnings.length > 1000 ||
      p.sourceWarnings.some((n) => typeof n !== 'string'))
  )
    throw new Error('Invalid CAD import notes.');
  if (
    p.displayMeshVersion !== undefined &&
    (!Number.isInteger(p.displayMeshVersion) || p.displayMeshVersion < 1)
  )
    throw new Error('Invalid display mesh version.');
  if (
    p.teamSheetId !== undefined &&
    (typeof p.teamSheetId !== 'string' || !/^[\w-]{20,150}$/.test(p.teamSheetId))
  )
    throw new Error('Invalid shared spreadsheet ID.');
  if (p.trackerUrl !== undefined && typeof p.trackerUrl !== 'string')
    throw new Error('Invalid tracker link.');
  if (
    p.assemblyCopies !== undefined &&
    (!Number.isInteger(p.assemblyCopies) || p.assemblyCopies < 1 || p.assemblyCopies > 1000)
  )
    throw new Error('Invalid assembly copies.');
  if (
    p.defaultSpare !== undefined &&
    (!Number.isInteger(p.defaultSpare) || p.defaultSpare < 0 || p.defaultSpare > 1000)
  )
    throw new Error('Invalid spare amount.');
  const filePath = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.length > 0 &&
    value.length < 1024 &&
    !value.split('/').some((v) => !v || v === '.' || v === '..' || /[\\\x00-\x1f]/.test(v));
  const fileList = (value: unknown): value is string[] =>
    Array.isArray(value) && value.length <= 5000 && value.every(filePath);
  const hash = (value: unknown, length = 64) =>
    typeof value === 'string' && new RegExp(`^[a-f0-9]{${length}}$`).test(value);
  const validCommit = (c: GitCommit) =>
    c &&
    hash(c.sha, 40) &&
    typeof c.message === 'string' &&
    typeof c.author === 'string' &&
    Number.isFinite(Date.parse(c.date)) &&
    (c.login === undefined || typeof c.login === 'string') &&
    (c.avatar === undefined ||
      (typeof c.avatar === 'string' && /^https:\/\/avatars\.githubusercontent\.com\//.test(c.avatar)));
  if (
    p.recordedCommits !== undefined &&
    (!Array.isArray(p.recordedCommits) || !p.recordedCommits.every(validCommit))
  )
    throw new Error('Invalid saved commits.');
  if (p.gitSource) {
    const s = p.gitSource;
    if (
      s.subassemblies !== undefined &&
      (!Array.isArray(s.subassemblies) ||
        s.subassemblies.length > 5000 ||
        s.subassemblies.some(
          (a) => !a || !filePath(a.path) || !filePath(a.name) || typeof a.configuration !== 'string'
        ))
    )
      throw new Error('Invalid subassembly references.');
    if (s.head && (!validCommit(s.head) || s.head.sha !== s.commit))
      throw new Error('Invalid saved GitHub commit.');
    if (
      !/^[\w.-]+\/[\w.-]+$/.test(s.repository) ||
      typeof s.branch !== 'string' ||
      !s.branch ||
      s.branch.length > 256 ||
      !filePath(s.assembly) ||
      !hash(s.commit, 40) ||
      (s.preparedCommit !== '' && !hash(s.preparedCommit, 40)) ||
      !fileList(s.assemblyFiles) ||
      !s.files ||
      typeof s.files !== 'object' ||
      Array.isArray(s.files) ||
      Object.keys(s.files).length > 5000 ||
      !Object.entries(s.files).every(([name, sha]) => filePath(name) && hash(sha, 40)) ||
      !Number.isFinite(Date.parse(s.checkedAt)) ||
      typeof s.autoUpdate !== 'boolean' ||
      (s.configuration !== undefined && (typeof s.configuration !== 'string' || s.configuration.length > 256))
    )
      throw new Error('Invalid GitHub connection.');
  }
  if (p.cutHistory !== undefined) {
    if (!Array.isArray(p.cutHistory) || p.cutHistory.length > 100000) throw new Error('Invalid cut history.');
    const seen = new Set<string>();
    for (const h of p.cutHistory) {
      if (
        !h ||
        !['id', 'partId', 'name', 'revision', 'material'].every(
          (k) => typeof h[k as keyof typeof h] === 'string'
        ) ||
        seen.has(h.id) ||
        (h.successorId !== undefined && typeof h.successorId !== 'string') ||
        !Number.isFinite(Date.parse(h.at)) ||
        (h.commit !== undefined && !hash(h.commit, 40)) ||
        !['updated', 'removed', 'merged'].includes(h.reason) ||
        (h.stockThickness != null && !validThickness(h.stockThickness)) ||
        ![h.cut, h.required, h.spare].every((n) => Number.isInteger(n) && n >= 0 && n <= 100000)
      )
        throw new Error('Invalid cut history record.');
      seen.add(h.id);
    }
  }
  if (p.googleSheet) {
    const s = p.googleSheet;
    if (
      !/^[\w-]{20,150}$/.test(s.spreadsheetId) ||
      !Number.isInteger(s.partSheetId) ||
      s.partSheetId < 0 ||
      !Number.isInteger(s.logSheetId) ||
      s.logSheetId < 0 ||
      typeof s.url !== 'string' ||
      typeof s.title !== 'string' ||
      ((s.assemblyKey !== undefined || s.branchKey !== undefined) &&
        (!hash(s.assemblyKey, 64) || !hash(s.branchKey, 64) || typeof s.assemblyTitle !== 'string')) ||
      (s.tabTitle !== undefined && typeof s.tabTitle !== 'string') ||
      (s.copiesChecked !== undefined && typeof s.copiesChecked !== 'boolean') ||
      !Array.isArray(s.keys) ||
      !s.keys.every((k) => typeof k === 'string')
    )
      throw new Error('Invalid Google Sheets connection.');
  }
  const validEvent = (e: CutEvent) =>
    e &&
    typeof e.id === 'string' &&
    typeof e.partId === 'string' &&
    typeof e.revision === 'string' &&
    Number.isInteger(e.delta) &&
    e.delta !== 0 &&
    Math.abs(e.delta) <= 100000 &&
    (e.by === undefined || typeof e.by === 'string') &&
    Number.isFinite(Date.parse(e.at));
  if (p.cutEvents !== undefined) {
    if (
      !Array.isArray(p.cutEvents) ||
      !p.cutEvents.every(
        (e) =>
          validEvent(e) &&
          typeof e.name === 'string' &&
          (e.material === undefined || typeof e.material === 'string')
      ) ||
      new Set(p.cutEvents.map((e) => e.id)).size !== p.cutEvents.length
    )
      throw new Error('Invalid recorded cuts.');
  }
  if (p.pendingPartUpdates !== undefined) {
    if (
      !Array.isArray(p.pendingPartUpdates) ||
      p.pendingPartUpdates.length > 10000 ||
      (p.pendingPartUpdates.length && !p.googleSheet)
    )
      throw new Error('Invalid pending tracker updates.');
    const keys = new Set<string>();
    for (const u of p.pendingPartUpdates) {
      const row = u?.part;
      if (
        !row ||
        typeof u.id !== 'string' ||
        typeof u.publishReview !== 'boolean' ||
        typeof u.allowCreate !== 'boolean' ||
        ![u.reviewId, u.commentId, u.nameId, u.quantityId].every(
          (id) => id === undefined || (typeof id === 'string' && /^[\w-]{16,128}$/.test(id))
        ) ||
        (u.commentId !== undefined && typeof row.notes !== 'string') ||
        ![row.id, row.name, row.revision, row.material].every((s) => typeof s === 'string') ||
        (row.grain !== undefined &&
          (!['parallel', 'perpendicular', 'free'].includes(row.grain) || !Number.isFinite(row.grainAngle))) ||
        typeof row.reviewed !== 'boolean' ||
        !Number.isInteger(row.cut) ||
        row.cut < 0 ||
        row.cut > 100000 ||
        !Number.isInteger(row.quantity) ||
        row.quantity < 1 ||
        !Number.isInteger(row.spare ?? 0) ||
        (row.spare ?? 0) < 0 ||
        row.quantity + (row.spare ?? 0) > 100000 ||
        (row.stockThickness != null && !validThickness(row.stockThickness))
      )
        throw new Error('Invalid pending tracker row.');
      const key = JSON.stringify([row.id, row.revision]);
      if (keys.has(key)) throw new Error('Duplicate pending tracker row.');
      keys.add(key);
    }
  }
  if (p.pendingCuts !== undefined) {
    if (
      !Array.isArray(p.pendingCuts) ||
      p.pendingCuts.length > 10000 ||
      (p.pendingCuts.length && !p.googleSheet)
    )
      throw new Error('Invalid pending cutting updates.');
    const events = new Set<string>();
    for (const e of p.pendingCuts) {
      if (!validEvent(e) || events.has(e.id)) throw new Error('Invalid pending cutting update.');
      events.add(e.id);
    }
  }
  const ids = new Set<string>(),
    instanceIds = new Set<string>();
  const meshValid = (mesh: Mesh) =>
    mesh &&
    Array.isArray(mesh.vertices) &&
    Array.isArray(mesh.indices) &&
    mesh.vertices.length % 3 === 0 &&
    mesh.indices.length % 3 === 0 &&
    mesh.vertices.every(Number.isFinite) &&
    mesh.indices.every((i) => Number.isInteger(i) && i >= 0 && i < mesh.vertices.length / 3);
  const basisValid = (basis?: SheetBasis) =>
    !basis ||
    ([basis.xAxis, basis.yAxis].every(
      (v) =>
        Array.isArray(v) &&
        v.length === 3 &&
        v.every(Number.isFinite) &&
        Math.abs(Math.hypot(...v) - 1) < 0.001
    ) &&
      Math.abs(basis.xAxis.reduce((sum, n, i) => sum + n * basis.yAxis[i], 0)) < 0.001);
  for (const part of p.parts) {
    if (!part || typeof part.id !== 'string' || ids.has(part.id))
      throw new Error('Invalid or duplicate part identifiers.');
    ids.add(part.id);
    for (const field of ['name', 'sourceName', 'assemblyPath', 'material', 'revision', 'notes'] as const)
      if (typeof part[field] !== 'string') throw new Error('Invalid part metadata.');
    if (part.pdfUrl !== undefined && typeof part.pdfUrl !== 'string') throw new Error('Invalid PDF link.');
    if (part.cadUpdated !== undefined && typeof part.cadUpdated !== 'boolean')
      throw new Error('Invalid CAD review state.');
    if (part.sourceStale !== undefined && typeof part.sourceStale !== 'boolean')
      throw new Error('Invalid CAD refresh state.');
    if (part.git) {
      const g = part.git;
      if (
        !p.gitSource ||
        typeof g.key !== 'string' ||
        g.key.length > 1400 ||
        !filePath(g.path) ||
        typeof g.configuration !== 'string' ||
        g.configuration.length > 256 ||
        !fileList(g.files) ||
        !g.files.includes(g.path) ||
        !hash(g.fingerprint) ||
        !hash(g.geometry)
      )
        throw new Error('Invalid GitHub part source.');
    }
    for (const field of ['subsystem', 'cadFile', 'cadUrl', 'cutDate', 'allocationId', 'splitOrigin'] as const)
      if (part[field] !== undefined && typeof part[field] !== 'string')
        throw new Error('Invalid tracker metadata.');
    if (part.spareOverride !== undefined && typeof part.spareOverride !== 'boolean')
      throw new Error('Invalid spare override.');
    if (
      part.subassemblyCut !== undefined &&
      (!Number.isInteger(part.subassemblyCut) || part.subassemblyCut < 0 || part.subassemblyCut > part.cut)
    )
      throw new Error('Invalid subassembly count.');
    if (
      part.spare !== undefined &&
      (!Number.isInteger(part.spare) || part.spare < 0 || targetCount(part) > 100000)
    )
      throw new Error('Invalid spare quantity.');
    if (
      part.sourceNames !== undefined &&
      (!Array.isArray(part.sourceNames) || !part.sourceNames.every((n) => typeof n === 'string'))
    )
      throw new Error('Invalid source part names.');
    if (part.thickness !== null && !validThickness(part.thickness)) throw new Error('Invalid CAD thickness.');
    if (
      part.stockThickness !== undefined &&
      part.stockThickness !== null &&
      !validThickness(part.stockThickness)
    )
      throw new Error('Invalid sheet thickness.');
    for (const field of ['included', 'reviewed'] as const)
      if (typeof part[field] !== 'boolean') throw new Error('Invalid review state.');
    if (!['parallel', 'perpendicular', 'free'].includes(part.grain) || !Number.isFinite(part.grainAngle))
      throw new Error('Invalid grain direction.');
    if (
      !Number.isInteger(part.quantity) ||
      part.quantity < 1 ||
      part.quantity > 100000 ||
      !Number.isInteger(part.cut) ||
      part.cut < 0 ||
      part.cut > 100000
    )
      throw new Error('Invalid cutting quantities.');
    if (!meshValid(part.mesh)) throw new Error('Invalid assembly mesh.');
    if (!basisValid(part.sheetBasis)) throw new Error('Invalid sheet orientation.');
    if (part.instances !== undefined) {
      if (!Array.isArray(part.instances) || !part.instances.length)
        throw new Error('Invalid assembly placements.');
      for (const instance of part.instances) {
        if (
          !instance ||
          typeof instance.id !== 'string' ||
          instanceIds.has(instance.id) ||
          typeof instance.assemblyPath !== 'string' ||
          !meshValid(instance.mesh) ||
          !basisValid(instance.sheetBasis)
        )
          throw new Error('Invalid assembly placement.');
        instanceIds.add(instance.id);
      }
      if (instanceIds.size > 1000) throw new Error('Too many assembly placements.');
    }
    if (
      part.profileOptions &&
      (!part.profileOptions.larger ||
        !part.profileOptions.smaller ||
        !part.profileOptions.side ||
        part.profileOptions.larger.method !== 'larger-face' ||
        part.profileOptions.smaller.method !== 'smaller-face' ||
        part.profileOptions.side.method !== 'side-view')
    )
      throw new Error('Invalid tapered profile choices.');
    if (part.previousCut) {
      const prev = part.previousCut;
      if (
        !prev.profile ||
        !Number.isInteger(prev.cut) ||
        prev.cut < 1 ||
        prev.cut > 100000 ||
        typeof prev.revision !== 'string' ||
        typeof prev.material !== 'string' ||
        (prev.thickness !== null && !validThickness(prev.thickness))
      )
        throw new Error('Invalid previous cut.');
      part.reviewed = false;
    }
    const profiles = [
      ...(part.previousCut ? [part.previousCut.profile] : []),
      ...(part.profile ? [part.profile] : []),
      ...Object.values(part.profileOptions || {}),
    ];
    for (const profile of profiles) {
      if (
        ![profile.width, profile.height, profile.tolerance].every((n) => Number.isFinite(n) && n > 0) ||
        !Array.isArray(profile.loops) ||
        !profile.loops.length ||
        !profile.loops.every(
          (l) =>
            Array.isArray(l) &&
            l.length >= 3 &&
            l.every((v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))
        )
      )
        throw new Error('Invalid cut profile.');
      if (
        profile.cutLines !== undefined &&
        (profile.method !== 'side-view' ||
          !Array.isArray(profile.cutLines) ||
          !profile.cutLines.length ||
          !profile.cutLines.every(
            (l) =>
              Array.isArray(l) &&
              l.length >= 3 &&
              l.every((v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))
          ))
      )
        throw new Error('Invalid side-view cutting lines.');
    }
  }
  for (const part of p.parts) {
    // Older versions replaced the loaded revision with a temporary Git commit.
    if (part.sourceStale && part.git && part.revision.startsWith('pending:')) {
      part.revision = part.git.fingerprint;
      const saved = p.cutHistory
        ?.slice()
        .reverse()
        .find((h) => h.partId === part.id && h.revision === part.revision);
      if (saved) {
        part.cut = saved.cut;
        part.cutDate = saved.cutDate;
      }
    }
    part.name = repairPartLabel(part.name);
    part.sourceName = repairPartLabel(part.sourceName);
    if (part.sourceNames) part.sourceNames = part.sourceNames.map(repairPartLabel);
  }
  for (const entry of p.cutHistory ?? []) entry.name = repairPartLabel(entry.name);
  for (const event of p.cutEvents ?? []) event.name = repairPartLabel(event.name);
  for (const update of p.pendingPartUpdates ?? []) update.part.name = repairPartLabel(update.part.name);
  return p;
}
