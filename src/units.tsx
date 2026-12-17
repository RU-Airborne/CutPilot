import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
export type Units = 'imperial' | 'metric';
export const unitLabel = (units: Units) => (units === 'imperial' ? 'in' : 'mm');
export function measurement(mm: number | null, units: Units) {
  if (mm === null || !Number.isFinite(mm)) return '—';
  return `${Number((units === 'imperial' ? mm / 25.4 : mm).toFixed(3))} ${unitLabel(units)}`;
}
export function dimensions(width: number, height: number, units: Units) {
  const factor = units === 'imperial' ? 25.4 : 1;
  return `${Number((width / factor).toFixed(3))} × ${Number((height / factor).toFixed(3))} ${unitLabel(units)}`;
}
const UnitsContext = createContext<{ units: Units; setUnits: (units: Units) => void }>({
  units: 'imperial',
  setUnits: () => {},
});
export function UnitsProvider({ children }: { children: ReactNode }) {
  const [units, setUnits] = useState<Units>(() =>
    localStorage.getItem('cutpilot-units') === 'metric' ? 'metric' : 'imperial'
  );
  useEffect(() => localStorage.setItem('cutpilot-units', units), [units]);
  return <UnitsContext.Provider value={{ units, setUnits }}>{children}</UnitsContext.Provider>;
}
export const useUnits = () => useContext(UnitsContext);
