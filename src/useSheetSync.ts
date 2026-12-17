import { useCallback, useEffect, useRef, useState } from 'react';
import { applySheetSnapshot } from './sheets';
import { saveWorkspace } from './storage';
import type { Project } from './types';

export function useSheetSync(
  project: Project,
  setProject: React.Dispatch<React.SetStateAction<Project>>,
  loaded: boolean
) {
  const current = useRef(project);
  current.current = project;
  const running = useRef<Promise<boolean> | null>(null);
  const [syncing, setSyncing] = useState(false),
    [syncError, setSyncError] = useState(''),
    [lastSync, setLastSync] = useState('');
  const sync = useCallback(async () => {
    if (running.current) return running.current;
    const project = current.current,
      link = project.googleSheet;
    if (!link || !window.cutpilot) return false;
    const operation = (async () => {
      setSyncing(true);
      try {
        // Persist operation IDs before any write; uncertain responses can be retried.
        await saveWorkspace(project);
        const snapshot = await window.cutpilot!.googleSync(
          link,
          project.pendingCuts || [],
          project.pendingPartUpdates || []
        );
        setProject((p) =>
          p.importedAt === project.importedAt &&
          p.source === project.source &&
          p.googleSheet?.spreadsheetId === link.spreadsheetId &&
          p.googleSheet.partSheetId === link.partSheetId &&
          p.googleSheet.logSheetId === link.logSheetId
            ? applySheetSnapshot(p, snapshot)
            : p
        );
        setSyncError('');
        setLastSync(snapshot.syncedAt);
        return true;
      } catch (e) {
        setSyncError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setSyncing(false);
        running.current = null;
      }
    })();
    running.current = operation;
    return operation;
  }, [setProject]);
  const id = project.googleSheet?.spreadsheetId;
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
  return { sync, syncing, syncError, lastSync };
}
