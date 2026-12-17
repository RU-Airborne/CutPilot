// CutPilot version of SolidLocker's development-only first-run previews.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Theme } from '../theme';
import { ThemeChoiceDialog } from './ThemeChoiceDialog';
import GitHubSignIn from './GitHubSignIn';
import { StartingUpSplash, Welcome } from './shell/Welcome';

if (import.meta.env.DEV) void import('../styles/solidlocker/splash-preview.css');

const screens = ['Appearance', 'Starting up', 'Welcome', 'GitHub sign-in'] as const;
export function SplashGallery({ theme, onPreview }: { theme: Theme; onPreview: (theme?: Theme) => void }) {
  const [screen, setScreen] = useState<(typeof screens)[number]>();
  const ref = useRef<HTMLDialogElement>(null);
  const showing = !!screen;
  useEffect(() => {
    if (!showing) return;
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      onPreview();
    };
  }, [showing, onPreview]);
  const close = () => setScreen(undefined);
  return (
    <details className="setupsection devsection">
      <summary>Debug</summary>
      <p className="muted">Preview first-launch screens without saving changes or signing in.</p>
      <div className="splashrow">
        {screens.map((name) => (
          <button key={name} onClick={() => setScreen(name)}>
            {name}
          </button>
        ))}
      </div>
      {screen &&
        createPortal(
          <dialog ref={ref} className="splashstage" aria-label="Screen preview" onCancel={close}>
            <button className="splashclose" onClick={close}>
              Close preview
            </button>
            {screen === 'Appearance' && (
              <ThemeChoiceDialog initial={theme} onPreview={onPreview} onDone={() => setScreen('Welcome')} />
            )}
            {screen === 'Starting up' && <StartingUpSplash />}
            {screen === 'Welcome' && (
              <Welcome
                onOpen={close}
                onImport={close}
                onGitHub={() => setScreen('GitHub sign-in')}
                onSkip={close}
              />
            )}
            {screen === 'GitHub sign-in' && (
              <div className="center launch-stage">
                <fieldset disabled className="modal github-dialog repopickmodal" aria-label="Sign-in preview">
                  <GitHubSignIn onSignedIn={close} onClose={close} />
                </fieldset>
              </div>
            )}
          </dialog>,
          document.body
        )}
    </details>
  );
}
