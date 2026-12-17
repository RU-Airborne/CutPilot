// Adapted from SolidLocker NavRail, GPL-3.0.
import { useLayoutEffect, useRef, useState } from 'react';
import { Download, Layers3, ListChecks, Pin, UserRound } from 'lucide-react';
import { CogGlyph } from '../CogGlyph';
import { CutPilotLogo } from '../CutPilotLogo';
import type { GitHubStatus } from '../../types';
import { UserAvatar } from '../UserAvatar';
export const pageLabels = {
  parts: 'Part review',
  tracker: 'Cut tracker',
  export: 'PDF export',
  settings: 'Settings',
} as const;
export type Page = keyof typeof pageLabels;
export function NavRail({
  page,
  onGo,
  account,
}: {
  page: Page;
  onGo: (page: Page) => void;
  account: GitHubStatus;
}) {
  const [pinned, setPinned] = useState(() => localStorage.getItem('cutpilot-rail-pinned') === 'true');
  const pane = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = pane.current!,
      button = element.querySelector<HTMLElement>(`[data-page="${page}"]`)!;
    function measure() {
      const rect = button.getBoundingClientRect(),
        top = rect.top - element.getBoundingClientRect().top;
      setIndicator((previous) =>
        previous?.top === top && previous.height === rect.height ? previous : { top, height: rect.height }
      );
    }
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    observer?.observe(button);
    return () => observer?.disconnect();
  }, [page]);
  const name = account.name || account.login;
  function pin() {
    setPinned((value) => {
      localStorage.setItem('cutpilot-rail-pinned', String(!value));
      return !value;
    });
  }
  const item = (value: Page, icon: React.ReactNode) => (
    <button
      data-page={value}
      className={'railitem' + (page === value ? ' active' : '')}
      title={pageLabels[value]}
      aria-current={page === value ? 'page' : undefined}
      onClick={() => onGo(value)}
    >
      <span className="railicon" aria-hidden="true">
        {icon}
      </span>
      <span className="raillabel">{pageLabels[value]}</span>
    </button>
  );
  return (
    <nav className={'navrail' + (pinned ? ' open' : '')} aria-label="CutPilot pages">
      <div className="railpane" ref={pane}>
        {indicator && (
          <span
            className="rail-selection"
            aria-hidden="true"
            style={{ height: indicator.height, transform: `translateY(${indicator.top}px)` }}
          />
        )}
        <div className="railbrand">
          <CutPilotLogo className="raillogo" />
          <span className="railwordmark">CutPilot</span>
          <button
            className="railpin"
            onClick={pin}
            title={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
            aria-label={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
            aria-pressed={pinned}
          >
            <Pin size={14} />
          </button>
        </div>
        <div className="railitems">
          {item('parts', <Layers3 size={19} />)}
          {item('tracker', <ListChecks size={19} />)}
          {item('export', <Download size={19} />)}
        </div>
        <span className="railspacer" />
        <div className="railitems railfoot">
          <div
            className="railaccount"
            title={account.signedIn ? `${name} (@${account.login})` : 'Not signed in to GitHub'}
          >
            <span className="railicon railface" aria-hidden="true">
              {account.signedIn ? (
                <UserAvatar image={account.avatar} name={name} size={32} />
              ) : (
                <UserRound size={26} />
              )}
            </span>
            <span className="raillabel railwho">
              <span className="railwho-name">{account.signedIn ? name : 'Not signed in'}</span>
              {account.signedIn && <span className="railwho-handle muted">@{account.login}</span>}
            </span>
          </div>
          {item('settings', <CogGlyph />)}
        </div>
      </div>
    </nav>
  );
}
