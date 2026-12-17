// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useSheetSync } from './useSheetSync';
import { queueTrackerChanges, setCutCount, sheetPartKey } from './sheets';
import { setAssemblyCopies } from './quantities';
import demo from './demo.json';
import type { Bridge, Project, SheetSnapshot } from './types';

vi.mock('./storage', () => ({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it.each([true, false])('switches during a read with two sets and two cuts, online %s', async (online) => {
  const p = structuredClone(demo) as Project;
  const part = p.parts[0];
  p.parts = [part];
  Object.assign(part, { quantity: 1, cut: 0 });
  const link = {
    spreadsheetId: 'A'.repeat(32),
    title: 'Tail',
    url: 'https://docs.google.com/spreadsheets/d/' + 'A'.repeat(32),
    partSheetId: 1,
    logSheetId: 2,
    keys: [sheetPartKey(part.id, part.revision)],
  };
  p.googleSheet = link;
  const row = { partId: part.id, name: part.name, revision: part.revision, cut: 0, quantity: 1 };
  const initial = { link, rows: [row], acknowledged: [], syncedAt: '2026-12-17T12:00:00Z' };
  const edited = setCutCount(queueTrackerChanges(p, setAssemblyCopies(p, 2)), part.id, 2);
  let finish!: (result: SheetSnapshot) => void;
  const googleSync = vi.fn().mockReturnValueOnce(new Promise<SheetSnapshot>((resolve) => (finish = resolve)));
  if (online)
    googleSync.mockResolvedValueOnce({
      ...initial,
      rows: [{ ...row, quantity: 2, cut: 2 }],
      acknowledged: [edited.pendingCuts![0].id],
      acknowledgedParts: [edited.pendingPartUpdates![0].id],
    });
  else googleSync.mockRejectedValueOnce(new Error('Offline'));
  window.cutpilot = { googleSync } as unknown as Bridge;
  let edit!: () => void, flush!: () => Promise<Project>;
  function Harness() {
    const [current, setProject] = useState(p);
    edit = () => setProject(edited);
    flush = useSheetSync(current, setProject, true).flush;
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Harness />));
    act(() => edit());
    await act(async () => {
      const saving = flush();
      finish(initial);
      const saved = await saving;
      expect(saved.parts[0]).toMatchObject({ quantity: 2, cut: 2 });
      expect(saved.pendingCuts).toEqual(online ? [] : edited.pendingCuts);
      expect(saved.pendingPartUpdates).toEqual(online ? [] : edited.pendingPartUpdates);
    });
    expect(googleSync).toHaveBeenCalledTimes(2);
    expect(googleSync.mock.lastCall?.slice(1)).toEqual([edited.pendingCuts, edited.pendingPartUpdates]);
  } finally {
    act(() => root.unmount());
    delete window.cutpilot;
  }
});
