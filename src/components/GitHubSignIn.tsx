// Adapted from SolidLocker's SignInDialog and account settings, GPL-3.0.
import { useState } from 'react';
import { ExternalLink, Github, LoaderCircle } from 'lucide-react';
import type { GitHubStatus } from '../types';
export default function GitHubSignIn({
  onSignedIn,
  onClose,
}: {
  onSignedIn: (account: GitHubStatus) => void;
  onClose: () => void;
}) {
  const [waiting, setWaiting] = useState(false),
    [error, setError] = useState(''),
    [advanced, setAdvanced] = useState(false),
    [token, setToken] = useState('');
  async function signIn(value?: string, existing = false) {
    setWaiting(true);
    setError('');
    try {
      if (!window.cutpilot) throw new Error('GitHub sign-in is available in the desktop app.');
      onSignedIn(
        await (existing ? window.cutpilot.githubUseExistingSignIn() : window.cutpilot.githubSignIn(value))
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWaiting(false);
      setToken('');
    }
  }
  return (
    <section className="github-signin">
      <div className="signin-mark">
        <Github size={38} />
      </div>
      <h2>Sign in to GitHub</h2>
      <p>Use your GitHub account to open an assembly or part and follow changes with the team.</p>
      <p className="muted">
        Your browser will prompt you to authenticate. If you've already signed in with SolidLocker, your
        session is saved and can be reused.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {waiting ? (
        <div className="signin-wait" role="status">
          <LoaderCircle size={20} className="spin" />
          <span>
            Waiting for GitHub…<small>Finish signing in through your browser.</small>
          </span>
        </div>
      ) : (
        <button className="setup-primary" onClick={() => void signIn()}>
          <Github size={18} />
          Sign in with GitHub
        </button>
      )}
      <button className="linkish" disabled={waiting} onClick={() => void signIn(undefined, true)}>
        I already signed in
      </button>
      <details open={advanced} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
        <summary>Use an access token</summary>
        <p className="muted small">Give the token read access to the CAD repository’s Contents.</p>
        <div className="setuprow">
          <input
            aria-label="GitHub access token"
            type="password"
            autoComplete="off"
            value={token}
            disabled={waiting}
            onChange={(e) => setToken(e.target.value)}
          />
          <button disabled={waiting || !token.trim()} onClick={() => void signIn(token)}>
            Connect
          </button>
        </div>
        <button
          className="linkish"
          onClick={() =>
            void window.cutpilot?.openLink('https://github.com/settings/personal-access-tokens/new')
          }
        >
          <ExternalLink size={13} />
          Create a token on GitHub
        </button>
      </details>
      <div className="modal-actions">
        <button
          onClick={() => {
            if (waiting) void window.cutpilot?.githubCancelSignIn();
            onClose();
          }}
        >
          {waiting ? 'Cancel sign-in' : 'Back'}
        </button>
      </div>
    </section>
  );
}
