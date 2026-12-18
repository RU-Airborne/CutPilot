import { describe, it, expect } from 'vitest';
import { previewTracker, validWebLink, trackerSourceWarnings } from './tracker';
import { ready, status } from './model';
import demo from './demo.json';
import type { Project, TrackerRow } from './types';
const fresh = () => structuredClone(demo) as Project;
const row = (p: Project, patch: Partial<TrackerRow> = {}): TrackerRow => ({
  name: p.parts[0].name,
  revision: p.parts[0].revision,
  ...patch,
});
describe('tracker imports', () => {
  it('keeps matching CAD revisions on different branches separate', () => {
    const source = { repository: 'Team/Plane', branch: 'Prototype-1', assembly: 'Wing.SLDASM' };
    expect(trackerSourceWarnings({ ...source, repository: 'team/plane' }, source)).toEqual([]);
    expect(() => trackerSourceWarnings({ ...source, branch: 'Prototype-2' }, source)).toThrow(/Prototype-1/);
    expect(() => trackerSourceWarnings({ ...source, assembly: 'Tail.SLDASM' }, source)).toThrow(/Wing/);
    expect(trackerSourceWarnings(source)[0]).toContain('no branch information');
  });
  it('previews count and PDF changes without mutating the current project', () => {
    const p = fresh(),
      before = structuredClone(p);
    const result = previewTracker(p, [
      row(p, { quantity: 5, cut: 2, pdfUrl: 'https://drive.google.com/file/d/example/view' }),
    ]);
    expect(p).toEqual(before);
    expect(result.changes).toHaveLength(1);
    expect(result.project.parts[0].cut).toBe(2);
    expect(result.project.parts[0].quantity).toBe(5);
    expect(result.project.parts[0].pdfUrl).toContain('drive.google.com');
    expect(result.project.parts[0].reviewed).toBe(p.parts[0].reviewed);
  });
  it('skips mismatched and missing revisions', () => {
    const p = fresh();
    p.parts[0].revision = 'B';
    for (const revision of ['A', '']) {
      const result = previewTracker(p, [row(p, { revision, cut: 1 })]);
      expect(result.changes).toHaveLength(0);
      expect(result.warnings[0]).toContain('revision');
    }
  });
  it('does not allocate a definition total across repeated assembly occurrences', () => {
    const p = fresh();
    p.parts = [p.parts[0], { ...p.parts[0], id: 'second' }];
    const result = previewTracker(p, [row(p, { quantity: 2, cut: 2 })]);
    expect(result.changes).toHaveLength(0);
    expect(result.warnings[0]).toContain('multiple assembly occurrences');
    const exact = previewTracker(p, [row(p, { partId: 'second', quantity: 2, cut: 1 })]);
    expect(exact.changes).toHaveLength(1);
    expect(exact.changes[0].id).toBe('second');
  });
  it('never falls back to a name for an unknown occurrence ID', () => {
    const p = fresh();
    const result = previewTracker(p, [row(p, { partId: 'old-id', cut: 1 })]);
    expect(result.changes).toHaveLength(0);
    expect(result.unmatched).toBe(1);
  });
  it('leaves duplicate rows unchanged and rejects impossible counts', () => {
    const p = fresh();
    const result = previewTracker(p, [row(p, { cut: 0 }), row(p, { cut: 1 })]);
    expect(result.changes).toHaveLength(0);
    expect(result.warnings[0]).toContain('multiple tracker rows');
    expect(previewTracker(p, [row(p, { cut: -1 })]).changes).toHaveLength(0);
  });
  it('keeps local counts when a file only supplies a PDF link', () => {
    const p = fresh();
    p.parts[0].cut = 1;
    const result = previewTracker(p, [row(p, { pdfUrl: 'https://example.com/part.pdf' })]);
    expect(result.project.parts[0].cut).toBe(1);
  });
  it('shows imported cut progress without granting PDF export review', () => {
    const p = fresh();
    p.parts[0].cut = 0;
    p.parts[0].reviewed = false;
    const part = previewTracker(p, [row(p, { cut: 1 })]).project.parts[0];
    expect(status(part)).toBe('complete');
    expect(ready(part)).toBe(false);
  });
  it('does not transfer progress onto a different material', () => {
    const p = fresh();
    p.parts[0].material = 'Balsa';
    expect(previewTracker(p, [row(p, { material: 'Plywood', cut: 1 })]).changes).toHaveLength(0);
  });
  it('only opens web URLs without embedded credentials', () => {
    expect(validWebLink('https://drive.google.com/file/d/a/view')).toBe(true);
    for (const url of [
      'file:///C:/file.exe',
      'javascript:alert(1)',
      'https://user:pass@example.com',
      'not a URL',
    ])
      expect(validWebLink(url)).toBe(false);
  });
  it('uses status-only completion only when chosen, covering required pieces but not spares', () => {
    const p = fresh();
    Object.assign(p.parts[0], { quantity: 4, spare: 2, cut: 0 });
    const rows = [row(p, { cutStatus: 'Cut Successfully', notes: '4' })];
    expect(previewTracker(p, rows).project.parts[0].cut).toBe(0);
    const confirmed = previewTracker(p, rows, true).project.parts[0];
    expect(confirmed.cut).toBe(4);
    expect(confirmed.spare).toBe(2);
    expect(status(confirmed)).toBe('partial');
    p.parts[0].cut = 8;
    expect(previewTracker(p, rows, true).project.parts[0].cut).toBe(8);
  });
  it('matches a repeated name by material and subsystem without transferring cuts between stocks', () => {
    const p = fresh(),
      first = p.parts[0];
    p.parts = [
      { ...first, material: 'Balsa', subsystem: 'Wing', cut: 0 },
      { ...first, id: 'ply', material: 'Plywood', subsystem: 'Wing', cut: 0 },
      { ...first, id: 'tail', material: 'Balsa', subsystem: 'Tail', cut: 0 },
    ];
    const result = previewTracker(p, [row(p, { material: 'Balsa', subsystem: 'Tail', cut: 2 })]);
    expect(result.project.parts.map((p) => p.cut)).toEqual([0, 0, 2]);
    expect(result.changes[0].id).toBe('tail');
  });
});

it('previews a branch report grain edit without changing the reference angle', () => {
  const p = fresh();
  Object.assign(p.parts[0], { grain: 'parallel', grainAngle: 35, reviewed: true });
  const preview = previewTracker(p, [row(p, { partId: p.parts[0].id, grain: 'free' })], false, true);
  expect(preview.changes[0].after).toMatchObject({ grain: 'free', grainAngle: 35, reviewed: false });
});
