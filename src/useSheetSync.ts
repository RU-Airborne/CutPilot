import { useCallback, useEffect, useRef, useState } from 'react';
import { withMaterials } from './materials';
import { applySheetSnapshot } from './sheets';
import { saveWorkspace } from './storage';
import type { Project } from './types';

function sameSheet(a: Project, b: Project) {
  const link = a.googleSheet;
  return (
    link &&
    a.importedAt === b.importedAt &&
    a.source === b.source &&
    b.googleSheet?.spreadsheetId === link.spreadsheetId &&
    b.googleSheet.partSheetId === link.partSheetId &&
    b.googleSheet.assemblyKey === link.assemblyKey &&
    b.googleSheet.logSheetId === link.logSheetId
  );
}

export function useSheetSync(
  project: Project,
  setProject: React.Dispatch<React.SetStateAction<Project>>,
  loaded: boolean
) {
  const current = useRef(project);
  current.current = project;
  const running = useRef<Promise<((p: Project) => Project) | undefined> | null>(null);
  const [syncing, setSyncing] = useState(false),
    [syncError, setSyncError] = useState(''),
    [lastSync, setLastSync] = useState('');
  const send = useCallback(
    async (project: Project) => {
      if (running.current) return running.current;
      const link = project.googleSheet;
      if (!link || !window.cutpilot) return;
      const operation = (async () => {
        setSyncing(true);
        try {
          // Persist operation IDs before any write; uncertain responses can be retried.
          await saveWorkspace(project);
          const snapshot = await window.cutpilot!.googleSync(
            withMaterials(link),
            project.pendingCuts || [],
            project.pendingPartUpdates || []
          );
          const merge = (p: Project) => (sameSheet(project, p) ? applySheetSnapshot(p, snapshot) : p);
          setProject(merge);
          if (sameSheet(project, current.current)) {
            setSyncError('');
            setLastSync(snapshot.syncedAt);
          }
          return merge;
        } catch (e) {
          if (sameSheet(project, current.current)) setSyncError(e instanceof Error ? e.message : String(e));
          return;
        } finally {
          setSyncing(false);
          running.current = null;
        }
      })();
      running.current = operation;
      return operation;
    },
    [setProject]
  );
  const sync = useCallback(async () => !!(await send(current.current)), [send]);
  // Switching assemblies can beat the edit timer or an earlier read. Save
  // the acknowledged totals in Recent projects, or keep the queue offline.
  async function flush() {
    if (!project.googleSheet || !pending) return project;
    let next = project;
    if (running.current) {
      const merge = await running.current;
      if (!merge) return next;
      next = merge(next);
    }
    if (!next.pendingCuts?.length && !next.pendingPartUpdates?.length) return next;
    const merge = await send(next);
    return merge ? merge(next) : next;
  }
  const id = project.googleSheet?.spreadsheetId;
  useEffect(() => {
    setLastSync('');
    setSyncError('');
  }, [id, project.importedAt]);
  // A readiness toggle can replace an edit without changing the queue length.
  const pending = [...(project.pendingCuts ?? []), ...(project.pendingPartUpdates ?? [])]
    .map((e) => e.id)
    .join(',');
  useEffect(() => {
    if (!loaded || !id) return;
    const refresh = () => void sync();
    refresh();
    const timer = setInterval(refresh, 15000);
    window.addEventListener('online', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', refresh);
    };
  }, [loaded, id, project.importedAt, sync]);
  useEffect(() => {
    if (!loaded || !id || !pending) return;
    const timer = setTimeout(() => void sync(), 500);
    return () => clearTimeout(timer);
  }, [loaded, id, pending, lastSync, sync]);
  return { sync, flush, syncing, syncError, lastSync };
}
