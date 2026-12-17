// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import demo from './demo.json';
import type { Profile, Project } from './types';
import { applyTaperMode, savedTaperMode, taperWarning } from './taper';
import { validateProject } from './model';

function project() {
  const p = structuredClone(demo) as Project;
  const part = p.parts.find((p) => p.profile)!;
  const larger = { ...part.profile!, method: 'larger-face' } as Profile;
  const smaller = { ...part.profile!, width: part.profile!.width - 1, method: 'smaller-face' } as Profile;
  const side = { ...part.profile!, method: 'side-view' } as Profile;
  part.profileOptions = { larger, smaller, side };
  part.profile = side;
  part.reviewed = true;
  part.cut = 1;
  return { p, id: part.id };
}
beforeEach(() => localStorage.clear());
describe('tapered profile setting', () => {
  it('defaults to side view and restores a saved choice', () => {
    expect(savedTaperMode()).toBe('side');
    localStorage.setItem('cutpilot-taper-mode', 'smaller');
    expect(savedTaperMode()).toBe('smaller');
  });
  it('points to the setting for the current PDF view', () => {
    const { p, id } = project();
    const warning = taperWarning(p.parts.find((part) => part.id === id)!);
    expect(warning).toContain('a side view');
    expect(warning).toContain('Settings → Tapered parts');
  });
  it('changes the profile, clears review and preserves cut quantities', () => {
    const { p, id } = project();
    const next = applyTaperMode(p, 'smaller');
    const part = next.parts.find((p) => p.id === id)!;
    expect(part.profile).toBe(part.profileOptions!.smaller);
    expect(part.reviewed).toBe(false);
    expect(part.cut).toBe(1);
    expect(p.parts.find((p) => p.id === id)!.reviewed).toBe(true);
    expect(taperWarning(part)).toContain('smaller face');
    expect(applyTaperMode(next, 'smaller')).toBe(next);
  });
  it('keeps saved readiness when the selected mode is unchanged', () => {
    const { p } = project();
    expect(applyTaperMode(p, 'side')).toBe(p);
    expect(validateProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
  it('rejects invalid geometry in an unused profile choice', () => {
    const { p, id } = project();
    p.parts.find((p) => p.id === id)!.profileOptions!.smaller.loops = [];
    expect(() => validateProject(p)).toThrow('Invalid cut profile');
  });
});
