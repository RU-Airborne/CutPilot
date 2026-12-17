import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project, GitHubStatus } from './types';
import { applyGitSnapshot, needsPreparation, reconcileGitProject, sourceIdentity } from './github';
import { validateProject } from './model';
import { applyTaperMode, savedTaperMode } from './taper';

export function useGitHubSync(
  project: Project,
  setProject: React.Dispatch<React.SetStateAction<Project>>,
  loaded: boolean,
  account: GitHubStatus,
  paused: boolean
) {
  const current = useRef(project);
  current.current = project;
  const running = useRef(false),
    attempted = useRef(''),
    triedShared = useRef('');
  const [checking, setChecking] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState('');
  const check = useCallback(
    async (manual = false, exportStep = false) => {
      const api = window.cutpilot,
        start = current.current,
        source = start.gitSource,
        identity = sourceIdentity(start);
      if (!api || !source || running.current || !account.signedIn) return;
      running.current = true;
      setChecking(true);
      try {
        const snapshot = await api.githubCheck(source);
        if (sourceIdentity(current.current) !== identity) return;
        const observed = applyGitSnapshot(current.current, snapshot);
        const refreshNeeded = needsPreparation(observed) || (observed.displayMeshVersion ?? 0) < 2;
        if (!refreshNeeded) setError('');
        // Record invalidation before waiting for CAD. This also keeps offline exports safe.
        current.current = observed;
        setProject((p) => (sourceIdentity(p) === identity ? applyGitSnapshot(p, snapshot) : p));
        const attempt = identity + snapshot.commit;
        const retryIncomplete =
          manual && (observed.partialImport || observed.exportBlocked || !observed.parts.length);
        if (refreshNeeded || retryIncomplete || exportStep) {
          // A teammate can publish a STEP export without changing the CAD branch.
          // Retry once when it appears, without repeatedly launching SolidWorks.
          const retry = !manual && attempted.current === attempt;
          if (retry && (triedShared.current === attempt || !api.productionRead)) return;
          if (!account.canPrepare || retry) {
            const available = await api.productionRead(observed.gitSource!);
            if (sourceIdentity(current.current) !== identity) return;
            if (!available.stepShared) {
              if (!account.canPrepare)
                setError(
                  available.stepOutdated
                    ? 'The shared STEP export predates this CAD revision. Prepare and share the updated assembly from SolidWorks.'
                    : 'No matching STEP export for this model and branch. Share it from Team sync on a computer with SolidWorks.'
                );
              return;
            }
            triedShared.current = attempt;
          }
          attempted.current = attempt;
          setPreparing(true);
          setError('');
          const prepared = validateProject(await api.githubPrepare(source, snapshot.commit));
          if (sourceIdentity(current.current) !== identity) return;
          setProject((p) =>
            sourceIdentity(p) === identity
              ? applyTaperMode(reconcileGitProject(p, prepared), savedTaperMode())
              : p
          );
        }
      } catch (e) {
        if (sourceIdentity(current.current) === identity)
          setError(e instanceof Error ? e.message : String(e));
      } finally {
        running.current = false;
        setChecking(false);
        setPreparing(false);
      }
    },
    [account.signedIn, account.canPrepare, setProject]
  );
  const identity = sourceIdentity(project),
    enabled = project.gitSource?.autoUpdate;
  useEffect(() => {
    setError('');
    attempted.current = '';
    triedShared.current = '';
  }, [identity]);
  useEffect(() => {
    if (!loaded || !identity || !enabled || paused) return;
    void check();
    const timer = setInterval(() => void check(), 60000);
    const focus = () => void check();
    window.addEventListener('focus', focus);
    window.addEventListener('online', focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', focus);
      window.removeEventListener('online', focus);
    };
  }, [identity, loaded, enabled, paused, check]);
  return { check: () => check(true), prepareStep: () => check(true, true), checking, preparing, error };
}
