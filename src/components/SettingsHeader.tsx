import { useState } from 'react';
import { version } from '../../package.json';
import { CutPilotLogo } from './CutPilotLogo';

function openUrl(url: string) {
  if (window.cutpilot) return window.cutpilot.openLink(url);
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Asks GitHub whether a newer release exists on demand. */
function UpdateTool() {
  const [busy, setBusy] = useState(false);
  const [word, setWord] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  function look() {
    if (!window.cutpilot?.checkForUpdate || busy) return;
    setBusy(true);
    setWord(null);
    setLink(null);
    window.cutpilot
      .checkForUpdate()
      .then((u) => {
        if (u.newer) {
          setWord(`CutPilot v${u.latest} is available. You have v${u.current}.`);
          setLink(u.url);
        } else {
          setWord(`CutPilot v${u.current} is up to date.`);
        }
      })
      .catch((e) => setWord(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  }
  return (
    <div className="updatetool" aria-live="polite">
      <button
        className="ghbtn"
        onClick={look}
        disabled={busy || !window.cutpilot?.checkForUpdate}
        title="Check GitHub for the latest CutPilot release"
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
          <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
          <path d="M3 21v-5h5" />
          <circle cx="12" cy="12" r="2.6" />
          <path d="M14.6 12h1.3M13.95 8.62l-.65 1.13M10.05 8.62l.65 1.13M8.1 12h1.3M10.05 15.38l.65-1.13M13.95 15.38l-.65-1.13" />
        </svg>
        {busy ? 'Checking…' : 'Check for updates'}
      </button>
      {word && <span className="muted small">{word}</span>}
      {link && (
        <button className="notice-ok" onClick={() => void openUrl(link)}>
          Open the release page
        </button>
      )}
    </div>
  );
}

export function SettingsHeader() {
  return (
    <div className="settingshead">
      <div className="settingsbrand">
        <CutPilotLogo className="settingslogo" />
        <div className="settingstitle">
          <div className="settingsname">
            <h2 id="settings-title">CutPilot</h2>
            {version && <span className="versiontag">v{version}</span>}
          </div>
          <span className="muted settingsby">
            by{' '}
            <a
              className="linkish inline"
              href="https://github.com/scavenx"
              onClick={(e) => {
                e.preventDefault();
                openUrl(e.currentTarget.href);
              }}
            >
              Scaven X
            </a>{' '}
            at RU Airborne
          </span>
        </div>
        <span className="spacer" />
        <div className="headerbtns">
          <button
            className="ghbtn"
            onClick={() => openUrl('https://github.com/RU-Airborne/CutPilot')}
            title="Open CutPilot on GitHub"
          >
            <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
            </svg>
            Open project on GitHub
          </button>
          <UpdateTool />
        </div>
      </div>
    </div>
  );
}
