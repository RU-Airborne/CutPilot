import { FolderOpen, Github, Upload } from 'lucide-react';
import { CutPilotLogo } from '../CutPilotLogo';

export function StartingUpSplash() {
  return (
    <div className="center launch-stage">
      <div className="card launch-card launchscreen" role="status">
        <CutPilotLogo className="setuplogo" />
        <h1>CutPilot</h1>
        <p className="muted">Starting up…</p>
      </div>
    </div>
  );
}

export function Welcome({
  login,
  onImport,
  onOpen,
  onGitHub,
  onSkip,
}: {
  login?: string;
  onImport: () => void;
  onOpen: () => void;
  onGitHub: () => void;
  onSkip?: () => void;
}) {
  return (
    <div className="center launch-stage welcome">
      <div className="card setupcard launch-card setuppick">
        <CutPilotLogo className="setuplogo" />
        <h1>{onSkip ? 'Welcome to CutPilot' : 'Open a project'}</h1>
        <p className="muted">
          {login
            ? `Signed in as @${login}. Choose a repository to start cutting.`
            : 'Sign in to open your team’s CAD files and share cut progress. You can also use your SolidLocker sign-in.'}
        </p>
        <div className="welcome-actions">
          <button className="setup-primary" onClick={onGitHub}>
            <Github size={18} />
            {login ? 'Open from GitHub' : 'Continue with GitHub'}
          </button>
          <span className="local-divider muted">Or work locally</span>
          <div className="local-actions">
            <button onClick={onImport}>
              <Upload size={18} />
              {document.documentElement.dataset.platform === 'windows'
                ? 'Import STEP or SLDPRT'
                : 'Import STEP'}
            </button>
            <button onClick={onOpen}>
              <FolderOpen size={18} />
              Open project
            </button>
          </div>
        </div>
        {onSkip && (
          <button className="launch-skip" onClick={onSkip}>
            Skip for now
          </button>
        )}
      </div>
    </div>
  );
}
