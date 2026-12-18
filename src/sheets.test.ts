import { it, expect } from 'vitest';
import { applySheetSnapshot, queueTrackerChanges, setCutCount, sheetPartKey } from './sheets';
import { validateProject } from './model';
import { setAssemblyCopies, splitMaterial } from './quantities';
import demo from './demo.json';
import type { Project, SheetSnapshot } from './types';
function fresh() {
  const p = structuredClone(demo) as Project;
  const part = p.parts[0];
  part.cut = 0;
  p.googleSheet = {
    spreadsheetId: 'spreadsheet_1234567890123456',
    title: 'Tracker',
    url: 'https://docs.google.com/spreadsheets/d/spreadsheet_1234567890123456',
    partSheetId: 1,
    logSheetId: 2,
    keys: [sheetPartKey(part.id, part.revision)],
  };
  return p;
}
it('syncs Required independently of cuts and preserves a newer copy edit across retries', () => {
  const p = fresh();
  p.parts = p.parts.slice(0, 1);
  const part = p.parts[0];
  Object.assign(part, { quantity: 1, spare: 0, cut: 2 });
  const two = queueTrackerChanges(p, setAssemblyCopies(p, 2));
  const first = validateProject(two).pendingPartUpdates![0];
  expect(first).toMatchObject({
    publishReview: false,
    allowCreate: false,
    quantityId: first.id,
    part: { quantity: 2, spare: 0, cut: 2 },
  });
  const note = queueTrackerChanges(two, { ...two, parts: [{ ...two.parts[0], notes: 'new note' }] });
  expect(note.pendingPartUpdates![0].quantityId).toBe(first.id);
  const one = queueTrackerChanges(note, setAssemblyCopies(note, 1));
  const snapshot: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [{ partId: part.id, name: part.name, revision: part.revision, cut: 2, quantity: 2 }],
    acknowledged: [],
    acknowledgedParts: [first.id],
    syncedAt: '2026-12-17T12:00:00Z',
  };
  const merged = applySheetSnapshot(one, snapshot, true);
  expect(merged.parts[0]).toMatchObject({ quantity: 1, cut: 2, notes: 'new note' });
  expect(merged.pendingPartUpdates![0].quantityId).not.toBe(first.id);
  expect(merged.pendingPartUpdates![0].commentId).toBe(note.pendingPartUpdates![0].id);
  expect(merged.pendingCuts).toEqual([]);
});

it('repairs an old one-set Required value once on a previously linked two-set workspace', () => {
  const p = fresh();
  p.parts = p.parts.slice(0, 1);
  const part = p.parts[0];
  part.quantity = 1;
  part.instances = [{ id: 'rib', assemblyPath: 'Tail/Rib', mesh: part.mesh }];
  const two = setAssemblyCopies(p, 2);
  const snapshot: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [{ partId: part.id, name: part.name, revision: part.revision, cut: 2, quantity: 1 }],
    acknowledged: [],
    syncedAt: '2026-12-17T12:00:00Z',
  };
  const fixed = applySheetSnapshot(two, snapshot);
  const update = validateProject(fixed).pendingPartUpdates![0];
  expect(update.quantityId).toBe(update.id);
  expect(fixed.parts[0]).toMatchObject({ quantity: 2, cut: 2 });
  expect(fixed.pendingCuts).toEqual([]);
  expect(applySheetSnapshot(fixed, snapshot).pendingPartUpdates).toEqual([update]);
  snapshot.acknowledgedParts = [update.id];
  const done = applySheetSnapshot(fixed, snapshot);
  expect(applySheetSnapshot(done, snapshot).pendingPartUpdates).toEqual([]);
  expect(applySheetSnapshot(two, snapshot, true).pendingPartUpdates).toBeUndefined();
  snapshot.rows[0].quantity = 5;
  expect(applySheetSnapshot(two, snapshot).pendingPartUpdates).toBeUndefined();
});
it('queues uniquely identified adjustments rather than replacement totals', () => {
  const p = fresh(),
    part = p.parts[0],
    next = setCutCount(p, part.id, 2, 'event-000000000001');
  expect(next.pendingCuts?.[0].delta).toBe(2);
  expect(next.parts[0].cut).toBe(2);
  expect(p.parts[0].cut).toBe(0);
  expect(validateProject(next)).toBe(next);
});
it('keeps new local cuts when an earlier sync response arrives', () => {
  const p = fresh(),
    part = p.parts[0];
  let next = setCutCount(p, part.id, 1, 'event-000000000001');
  next = setCutCount(next, part.id, 2, 'event-000000000002');
  const snapshot: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [{ partId: part.id, name: part.name, revision: part.revision, cut: 1 }],
    acknowledged: ['event-000000000001'],
    syncedAt: '2026-11-23T12:00:00Z',
  };
  const merged = applySheetSnapshot(next, snapshot);
  expect(merged.parts[0].cut).toBe(2);
  expect(merged.pendingCuts?.map((e) => e.id)).toEqual(['event-000000000002']);
});
it('a background refresh only changes cutting progress, not local readiness or metadata', () => {
  const p = fresh(),
    part = p.parts[0];
  part.material = 'New material';
  part.reviewed = false;
  const snapshot: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [
      {
        partId: part.id,
        name: part.name,
        revision: part.revision,
        material: 'Old material',
        reviewed: true,
        cut: 3,
      },
    ],
    acknowledged: [],
    syncedAt: '2026-11-23T12:00:00Z',
  };
  const merged = applySheetSnapshot(p, snapshot);
  expect(merged.parts[0].cut).toBe(3);
  expect(merged.parts[0].material).toBe('New material');
  expect(merged.parts[0].reviewed).toBe(false);
});
it('queues an included new revision with its starting count and a separate cut delta', () => {
  const p = fresh(),
    part = p.parts[0];
  part.revision = 'NEW';
  part.cut = 2;
  const next = setCutCount(p, part.id, 3, 'event-000000000001');
  expect(next.pendingPartUpdates).toHaveLength(1);
  expect(next.pendingPartUpdates?.[0]).toMatchObject({
    allowCreate: true,
    part: { id: part.id, revision: 'NEW', cut: 2 },
  });
  expect(next.pendingCuts?.[0]).toMatchObject({ partId: part.id, revision: 'NEW', delta: 1 });
  expect(next.parts[0].cut).toBe(3);
  expect(validateProject(next)).toBe(next);
});
it('keeps an excluded untracked revision local', () => {
  const p = fresh(),
    part = p.parts[0];
  part.revision = 'NEW';
  part.included = false;
  const next = setCutCount(p, part.id, 1, 'event-000000000001');
  expect(next.parts[0].cut).toBe(1);
  expect(next.pendingCuts).toEqual([]);
  expect(next.pendingPartUpdates).toBeUndefined();
});
it('a readiness toggle keeps the new row baseline from before its queued cut', () => {
  const p = fresh(),
    part = p.parts[0];
  part.revision = 'NEW';
  part.material = 'Balsa';
  part.reviewed = false;
  part.cut = 2;
  const cut = setCutCount(p, part.id, 3, 'event-000000000001');
  const reviewed = queueTrackerChanges(cut, {
    ...cut,
    parts: cut.parts.map((v) => (v.id === part.id ? { ...v, reviewed: true } : v)),
  });
  expect(reviewed.pendingPartUpdates).toHaveLength(1);
  expect(reviewed.pendingPartUpdates?.[0]).toMatchObject({
    allowCreate: true,
    publishReview: true,
    part: { revision: 'NEW', cut: 2, reviewed: true },
  });
  expect(reviewed.pendingCuts?.[0].delta).toBe(1);
});

it('syncs shared comments without dropping a newer local edit or applying different stock', () => {
  const p = fresh(),
    part = p.parts[0];
  part.notes = 'Original';
  part.reviewed = false;
  const edit = (project: Project, patch: Partial<typeof part>) =>
    queueTrackerChanges(project, {
      ...project,
      parts: project.parts.map((v, i) => (i === 0 ? { ...v, ...patch } : v)),
    });
  const reviewed = edit(p, { reviewed: true }),
    first = edit(reviewed, { notes: 'First edit' }),
    second = edit(first, { notes: 'Second edit' });
  const one = first.pendingPartUpdates![0],
    two = second.pendingPartUpdates![0];
  expect(two.reviewId).toBe(reviewed.pendingPartUpdates![0].id);
  expect(two.commentId).not.toBe(one.commentId);
  expect(validateProject(second)).toBe(second);
  const snapshot: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [
      {
        partId: part.id,
        name: part.name,
        revision: part.revision,
        notes: 'First edit',
        reviewed: false,
        material: part.material,
        stockThickness: part.thickness!,
        cut: 0,
      },
    ],
    acknowledged: [],
    acknowledgedParts: [one.id],
    syncedAt: '2026-12-03T12:00:00Z',
  };
  const waiting = applySheetSnapshot(second, snapshot);
  expect(waiting.parts[0]).toMatchObject({ notes: 'Second edit', reviewed: true });
  expect(waiting.pendingPartUpdates).toHaveLength(1);
  snapshot.acknowledgedParts = [two.id];
  snapshot.rows[0].notes = 'Updated on Windows';
  snapshot.rows[0].reviewed = true;
  expect(applySheetSnapshot(p, snapshot).parts[0]).toMatchObject({
    notes: 'Updated on Windows',
    reviewed: true,
  });
  snapshot.rows[0].stockThickness = 99;
  expect(applySheetSnapshot(p, snapshot).parts[0]).toMatchObject({
    notes: 'Updated on Windows',
    reviewed: false,
  });
});
it('syncs part labels in both directions and keeps newer pending names', () => {
  const p = fresh(),
    part = p.parts[0];
  const rename = (prev: Project, name: string) =>
    queueTrackerChanges(prev, {
      ...prev,
      parts: prev.parts.map((row) => (row.id === part.id ? { ...row, name } : row)),
    });
  const one = rename(p, 'HT 1'),
    two = rename(one, 'HT 2');
  const snapshot: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [{ partId: part.id, name: 'HT 1', revision: part.revision, cut: 0 }],
    acknowledged: [],
    acknowledgedParts: [one.pendingPartUpdates![0].id],
    syncedAt: new Date().toISOString(),
  };
  expect(applySheetSnapshot(two, snapshot).parts[0].name).toBe('HT 2');
  expect(applySheetSnapshot(p, snapshot).parts[0]).toMatchObject({
    name: 'HT 1',
    sourceName: part.sourceName,
  });
  expect(validateProject(two).pendingPartUpdates![0].nameId).toBeTruthy();
  expect(rename({ ...p, googleSheet: undefined }, 'Local').pendingPartUpdates).toBeUndefined();
});

it('keeps the operator with an offline cut until the next sync', () => {
  const p = fresh();
  const next = setCutCount(p, p.parts[0].id, 2, 'operator-cut-00001', undefined, '@wing-operator');
  const reopened = validateProject(JSON.parse(JSON.stringify(next)));
  expect(reopened.pendingCuts?.[0].by).toBe('@wing-operator');
  expect(reopened.cutEvents?.at(-1)?.by).toBe('@wing-operator');
});

it('publishes material and grain edits on unreviewed branch parts and accepts later dropdown changes', () => {
  const p = fresh(),
    part = p.parts[0];
  p.googleSheet!.assemblyKey = 'wing';
  part.reviewed = false;
  const next = queueTrackerChanges(p, {
    ...p,
    parts: [{ ...part, material: 'Maple', grain: 'parallel', grainAngle: 30 }],
  });
  const edit = next.pendingPartUpdates![0];
  expect(edit).toMatchObject({
    publishReview: true,
    part: { material: 'Maple', grain: 'parallel', grainAngle: 30 },
  });
  const reply: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [
      {
        partId: part.id,
        revision: part.revision,
        name: part.name,
        material: 'Plywood',
        cut: 0,
        reviewed: false,
      },
    ],
    acknowledged: [],
    syncedAt: new Date().toISOString(),
  };
  expect(applySheetSnapshot(next, reply).parts[0].material).toBe('Maple');
  expect(applySheetSnapshot(next, { ...reply, acknowledgedParts: [edit.id] }).parts[0].material).toBe(
    'Plywood'
  );
});

it('queues a split as one Required change and a separate uncut row, preserving the source cut and local file', () => {
  const p = fresh(),
    part = p.parts[0];
  p.googleSheet!.assemblyKey = 'wing';
  Object.assign(part, {
    material: 'Balsa',
    quantity: 3,
    cut: 1,
    pdfUrl: 'https://example.com/rib.pdf',
    instances: [0, 1, 2].map((i) => ({ id: String(i), assemblyPath: 'Wing/Rib', mesh: part.mesh })),
  });
  const split = queueTrackerChanges(p, splitMaterial(p, part.id, ['1'], 'Plywood', 'ply'), part.id);
  expect(split.pendingPartUpdates).toMatchObject([
    { allowCreate: false, quantityId: expect.any(String), part: { id: part.id, quantity: 2, cut: 1 } },
    { allowCreate: true, part: { id: 'ply', quantity: 1, cut: 0, material: 'Plywood', reviewed: false } },
  ]);
  expect(split.parts[0].pdfUrl).toBe(part.pdfUrl);
  expect(split.parts[1].pdfUrl).toBeUndefined();
});

it('syncs sheet grain choices without overwriting a pending local review or the reference angle', () => {
  const p = fresh(),
    part = p.parts[0];
  p.googleSheet!.assemblyKey = 'wing';
  Object.assign(part, { grain: 'parallel', grainAngle: 20, reviewed: true });
  const remote: SheetSnapshot = {
    link: p.googleSheet!,
    rows: [
      {
        partId: part.id,
        revision: part.revision,
        name: part.name,
        grain: 'perpendicular',
        cut: 0,
        reviewed: false,
      },
    ],
    acknowledged: [],
    syncedAt: new Date().toISOString(),
  };
  expect(applySheetSnapshot(p, remote).parts[0]).toMatchObject({
    grain: 'perpendicular',
    grainAngle: 20,
    reviewed: false,
  });
  const local = queueTrackerChanges(p, { ...p, parts: [{ ...part, grain: 'free', reviewed: false }] });
  expect(applySheetSnapshot(local, remote).parts[0].grain).toBe('free');
});
