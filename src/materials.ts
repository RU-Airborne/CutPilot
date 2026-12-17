// Colours follow SolidLocker's branch palette (GPL-3.0).
const presets: Record<string, number> = { balsa: 1, basswood: 0, plywood: 3, other: 12 };
const custom = [2, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15];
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
  const key = name.trim().toLowerCase();
  if (!key) return 'var(--muted)';
  let index = presets[key];
  if (index === undefined) {
    let hash = 0;
    for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    index = custom[hash % custom.length];
  }
  return `var(--material-${index})`;
}
