// Adapted from SolidLocker SyncChip, GPL-3.0.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function agoText(seconds: number): string {
  if (seconds < 60) return `${seconds}s ago`;
  const m = Math.floor(seconds / 60);
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ago`;
}

function SyncedDetail({ lastFetchAt, fetchIntervalS }: { lastFetchAt: number; fetchIntervalS: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const agoSec = Math.max(0, Math.round((now - lastFetchAt) / 1000));
  const nextSec = Math.max(0, fetchIntervalS - agoSec);
  return (
    <>
      Last checked {agoText(agoSec)}. Checking again in {nextSec}s.
    </>
  );
}

type Tone = 'ok' | 'busy' | 'warn' | 'bad';

function ToneMark({ tone }: { tone: Tone }) {
  const common = {
    viewBox: '0 0 16 16',
    width: 13,
    height: 13,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (tone === 'ok') {
    return (
      <svg {...common}>
        <path d="M2.5 8.6 6.2 12.3 13.5 4.2" />
      </svg>
    );
  }
  if (tone === 'bad') {
    return (
      <svg {...common}>
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    );
  }
  if (tone === 'warn') {
    return (
      <svg {...common}>
        <path d="M8 1.8 15 14H1z" />
        <path d="M8 6.4v3.1" />
        <path d="M8 11.7h.01" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="8" cy="8" r="3.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SyncChip({
  signedIn,
  needsPreparation,
  canPrepare,
  error,
  preparing,
  checking,
  autoUpdate,
  lastFetchAt,
  onSyncNow,
  onAuto,
  onSignIn,
}: {
  signedIn: boolean;
  needsPreparation: boolean;
  canPrepare: boolean;
  error: string;
  preparing: boolean;
  checking: boolean;
  autoUpdate: boolean;
  lastFetchAt: number | null;
  onSyncNow: () => void;
  onAuto: (enabled: boolean) => void;
  onSignIn: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null),
    popRef = useRef<HTMLDivElement>(null);
  let tone: Tone = 'ok',
    word = 'In sync',
    headline = 'In sync with GitHub',
    detail: React.ReactNode;
  if (!signedIn) {
    tone = 'warn';
    word = 'Sign in';
    headline = 'Connect to GitHub';
    detail = 'Sign in to check this branch for CAD changes.';
  } else if (error) {
    tone = 'warn';
    word = 'Update issue';
    headline = 'Could not refresh CAD';
    detail = error;
  } else if (preparing) {
    tone = 'busy';
    word = 'Preparing…';
    headline = 'Preparing updated CAD';
    detail = 'CutPilot is preparing the new part geometry.';
  } else if (checking) {
    tone = 'busy';
    word = 'Checking…';
    headline = 'Checking GitHub';
    detail = 'Looking for changes to this assembly and its parts.';
  } else if (needsPreparation) {
    tone = 'warn';
    word = canPrepare ? 'Update needed' : 'Needs CAD';
    headline = 'CAD preparation needed';
    detail = canPrepare
      ? 'Check now to prepare the latest geometry.'
      : 'Check again after a teammate shares STEP files, or open a prepared .cutpilot project.';
  } else if (!autoUpdate) {
    tone = 'warn';
    word = 'Auto-update off';
    headline = 'Automatic checks are paused';
    detail = 'Check now or turn on automatic updates for this branch.';
  } else if (lastFetchAt !== null) {
    detail = <SyncedDetail lastFetchAt={lastFetchAt} fetchIntervalS={60} />;
  } else {
    tone = 'busy';
    word = 'Not checked';
    headline = 'Check this branch';
    detail = 'Check GitHub for the latest CAD revision.';
  }

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setRect(btnRef.current?.getBoundingClientRect() ?? null);
    setOpen(true);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const follow = () => setRect(btnRef.current?.getBoundingClientRect() ?? null);
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (btnRef.current?.contains(t) || popRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    // Opening click must not immediately close it again.
    const id = window.setTimeout(() => {
      if (!disposed) window.addEventListener('mousedown', onDown);
    }, 0);
    window.addEventListener('keydown', onKey);
    return () => {
      disposed = true;
      window.clearTimeout(id);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const POP_W = 304;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`syncchip tone-${tone}`}
        onClick={toggle}
        title={`${headline}. Click for details.`}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span className="syncmark" aria-hidden="true">
          <ToneMark tone={tone} />
        </span>
        <span className="syncword">{word}</span>
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            ref={popRef}
            className="syncpop"
            role="dialog"
            aria-label="Sync with the team"
            style={{
              top: rect.bottom + 6,
              left: Math.max(8, Math.min(rect.left, window.innerWidth - POP_W - 8)),
              width: POP_W,
            }}
          >
            <p className="syncpop-state">{headline}</p>
            <p className="syncpop-detail muted small">{detail}</p>
            <label className="togglerow sync-auto">
              <input type="checkbox" checked={autoUpdate} onChange={(e) => onAuto(e.target.checked)} />
              Auto-update
            </label>
            {/* The arrows in the bar do this too. This is the one with a
                label. No spinner, the arrows are already turning. */}
            <button
              className="minibtn"
              onClick={signedIn ? onSyncNow : onSignIn}
              disabled={checking || preparing}
              title="Ask GitHub what your team has changed since the last check"
            >
              {checking ? 'Checking…' : signedIn ? 'Check now' : 'Sign in'}
            </button>
          </div>,
          document.body
        )}
    </>
  );
}
