// Adapted from SolidLocker src/theme.ts.
import { useEffect, useLayoutEffect, useState } from 'react';
export type Theme = 'system' | 'light' | 'dark';
const THEMES: Theme[] = ['system', 'light', 'dark'];
export function savedTheme() {
  const saved = localStorage.getItem('cutpilot-theme') as Theme | null;
  return saved && THEMES.includes(saved) ? saved : null;
}
export function useTheme(): [Theme, (next: Theme) => void, string, (theme?: Theme) => void] {
  const [preview, setPreview] = useState<Theme>();
  const [theme, setTheme] = useState<Theme>(() => savedTheme() ?? 'system');
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setSystemDark(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  const active = preview ?? theme;
  const effective = active === 'system' ? (systemDark ? 'dark' : 'light') : active;
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = effective;
    window.cutpilot?.setTheme(theme);
  }, [theme, effective]);
  return [
    theme,
    (next) => {
      localStorage.setItem('cutpilot-theme', next);
      setTheme(next);
      setPreview(undefined);
    },
    effective,
    setPreview,
  ];
}
