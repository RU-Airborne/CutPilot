import { useSyncExternalStore } from 'react';
import { FilterBar } from './FilterBar';

const event = 'cutpilot-team-timing';
const checks = [
  { value: '15000', label: '15 s' },
  { value: '30000', label: '30 s' },
  { value: '60000', label: '1 min' },
  { value: '300000', label: '5 min' },
];
const delays = [
  { value: '1500', label: '1.5 s' },
  { value: '30000', label: '30 s' },
  { value: '60000', label: '1 min' },
  { value: '300000', label: '5 min' },
];
function subscribe(update: () => void) {
  window.addEventListener(event, update);
  return () => window.removeEventListener(event, update);
}
function useTiming(key: string, options: typeof checks, fallback: string) {
  const value = useSyncExternalStore(subscribe, () => localStorage.getItem(key));
  return {
    options,
    value: options.find((o) => o.value === value)?.value ?? fallback,
    onChange(next: string) {
      localStorage.setItem(key, next);
      window.dispatchEvent(new Event(event));
    },
  };
}
export function useTeamTiming() {
  const poll = useTiming('cutpilot.team.pollMs', checks, '300000');
  const delay = useTiming('cutpilot.team.delayMs', delays, '300000');
  return { poll, delay };
}

export function TeamSyncSettings() {
  const { poll, delay } = useTeamTiming();
  return (
    <section className="setupsection">
      <h3>Team sync</h3>
      <div className="sync-timing">
        <span>Check GitHub for team changes</span>
        <FilterBar ariaLabel="Team sync check interval" {...poll} />
      </div>
      <div className="sync-timing">
        <span>Send pending edits after</span>
        <FilterBar ariaLabel="Team sync edit delay" {...delay} />
      </div>
    </section>
  );
}
