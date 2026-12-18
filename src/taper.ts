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
// A team assembly keeps its own profiles, including any unsent local change.
// Never turn this computer's default into a team edit on startup or refresh.
export function applyDefaultTaperMode(project: Project): Project {
  return project.teamBase ? project : applyTaperMode(project, savedTaperMode());
}

export function teamTaperMode(project: Project) {
  if (!project.teamBase) return;
  const choices = new Set(project.parts.filter((part) => part.profileOptions).map(taperMode));
  return choices.size > 1 ? null : choices.values().next().value;
}

// Callers decide whether the approval applies to the selected outline.
export function selectTaperProfile(part: Part, mode: TaperMode): Part {
  if (!part.profileOptions || taperMode(part) === mode) return part;
  const next = { ...part, profile: part.profileOptions[mode] };
  return { ...next, issue: taperWarning(next) };
}

export function applyTaperMode(project: Project, mode: TaperMode): Project {
  let changed = false;
  const parts = project.parts.map((part) => {
    const next = selectTaperProfile(part, mode);
    if (part === next) return part;
    changed = true;
    return { ...next, reviewed: false };
  });
  return changed ? { ...project, parts } : project;
}
