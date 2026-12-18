import { lightPalette, materialPresets } from '../backend/tracker-format.json';

export const stockKey = (name: string) => name.trim().toLowerCase();

// Keep the preset swatches reserved, even when a model only uses custom stock.
const presets = new Map(Object.entries(materialPresets).map(([name, index]) => [stockKey(name), index]));
const custom = lightPalette.map((_, i) => i).filter((i) => !Object.values(materialPresets).includes(i));

export function materialOptions(names: string[]) {
  const options = new Map<string, string>();
  for (const name of [...Object.keys(materialPresets), ...names]) {
    const key = stockKey(name);
    if (key && !options.has(key)) options.set(key, name.trim());
  }
  return options;
}

export function savedMaterials(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem('cutpilot-materials') || '[]');
    return Array.isArray(saved) ? saved.filter((v) => typeof v === 'string' && v.trim()) : [];
  } catch {
    return [];
  }
}
export function saveMaterial(name: string) {
  const next = [...new Set([...savedMaterials(), name])];
  localStorage.setItem('cutpilot-materials', JSON.stringify(next));
  return next;
}
export function materialColor(name: string) {
  const key = stockKey(name);
  if (!key) return 'var(--muted)';
  let index = presets.get(key);
  if (index === undefined) {
    let hash = 0;
    for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    index = custom[hash % custom.length];
  }
  return `var(--material-${index})`;
}

// Include local choices only in the Sheets request, never in the saved project or GitHub data.
export function withMaterials<T extends object>(data: T) {
  return { ...data, materialChoices: savedMaterials() };
}
