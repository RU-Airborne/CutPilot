import { useEffect, useState } from 'react';
import { branchColor } from './branches';
import type { GitSelection } from './types';

export function useProjectBranches(source: GitSelection | undefined, signedIn: boolean, theme: string) {
  const repository = signedIn ? source?.repository : undefined;
  const [result, setResult] = useState<{ repository: string; names: string[]; error: string }>();
  useEffect(() => {
    if (!repository) return;
    let active = true;
    window.cutpilot
      ?.githubBranches(repository)
      .then((names) => {
        if (active) setResult({ repository, names, error: '' });
      })
      .catch((error) => {
        if (active) setResult({ repository, names: [], error: error.message });
      });
    return () => {
      active = false;
    };
  }, [repository]);
  const current = result?.repository === repository ? result : undefined;
  const names = source ? [...new Set([source.branch, ...(current?.names ?? [])])] : [];
  const options = names.map((value) => ({
    value,
    label: value,
    color: branchColor(value, names, theme === 'light'),
  }));
  return { options, color: options[0]?.color, error: current?.error || '' };
}
