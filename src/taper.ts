import type { Part, Project, TaperMode } from './types';

export function savedTaperMode(): TaperMode {
  const saved = localStorage.getItem('cutpilot-taper-mode');
  return saved === 'larger' || saved === 'smaller' ? saved : 'side';
}
export function taperMode(part: Part): TaperMode {
  return part.profile?.method === 'larger-face'
    ? 'larger'
    : part.profile?.method === 'smaller-face'
      ? 'smaller'
      : 'side';
}
export function taperWarning(part: Part) {
  const mode = taperMode(part);
  const view =
    mode === 'larger' ? 'the larger face' : mode === 'smaller' ? 'the smaller face' : 'a side view';
  return `The two faces have different outlines. The PDF uses ${view}. You can change this in Settings → Tapered parts.`;
}
export function applyTaperMode(project: Project, mode: TaperMode): Project {
  let changed = false;
  const parts = project.parts.map((part) => {
    if (!part.profileOptions || taperMode(part) === mode) return part;
    changed = true;
    const next = { ...part, profile: part.profileOptions[mode], reviewed: false };
    return { ...next, issue: taperWarning(next) };
  });
  return changed ? { ...project, parts } : project;
}
