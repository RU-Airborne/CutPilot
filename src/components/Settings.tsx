import QuantityInput from './QuantityInput';
import GoogleSetup from './GoogleSetup';
import { Folder, Github } from 'lucide-react';
import { FilterBar } from './FilterBar';
import { useUnits } from '../units';
import { teamTaperMode } from '../taper';
import type { Theme } from '../theme';
import type { GoogleStatus, GitHubStatus, Project, TaperMode } from '../types';
import { SplashGallery } from './SplashGallery';
import { SettingsHeader } from './SettingsHeader';
import { TeamSyncSettings } from './TeamSyncSettings';
import { UserAvatar } from './UserAvatar';
import { BranchGlyph } from './BranchGlyph';
export default function Settings({
  theme,
  onPreview,
  onTheme,
  taper,
  onTaper,
  spare,
  onSpare,
  account,
  onGoogleConfigure,
  onGoogleSignIn,
  onGoogleSignOut,
  onGoogleHelp,
  github,
  teamSetupLoaded,
  project,
  onGitHubSignIn,
  onGitHubSignOut,
  onAuto,
}: {
  github: GitHubStatus;
  teamSetupLoaded: boolean;
  project: Project;
  onGitHubSignIn: () => void;
  onGitHubSignOut: () => void;
  onAuto: (enabled: boolean) => void;
  theme: Theme;
  onPreview: (theme?: Theme) => void;
  onTheme: (t: Theme) => void;
  taper: TaperMode;
  onTaper: (mode: TaperMode) => void;
  spare: number;
  onSpare: (amount: number) => void;
  account: GoogleStatus;
  onGoogleConfigure: () => void;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  onGoogleHelp: (url: string) => void;
}) {
  const { units, setUnits } = useUnits();
  const teamTaper = teamTaperMode(project);
  return (
    <section className="settingspage" aria-labelledby="settings-title">
      <SettingsHeader />
      <div className="settingsbody">
        <section className="setupsection">
          <h3>GitHub Account</h3>
          <div className="accountcard">
            <div className="accountavatar">
              {github.signedIn ? (
                <UserAvatar image={github.avatar} name={github.name || github.login} size={56} />
              ) : (
                <Github size={36} />
              )}
            </div>
            <div className="accountdetails">
              <span className="accountname">
                {github.signedIn ? github.name || github.login : 'Not signed in'}
              </span>
              {github.signedIn && <span className="accounthandle muted">@{github.login}</span>}
              <span className="accountstatus muted small">
                <span className={'statusdot' + (github.signedIn ? '' : ' off')} />
                {github.signedIn ? 'Connected to GitHub' : 'STEP projects do not need a GitHub account'}
              </span>
            </div>
            <div className="accountaction">
              <button onClick={github.signedIn ? onGitHubSignOut : onGitHubSignIn}>
                {github.signedIn ? 'Sign out' : 'Sign in'}
              </button>
            </div>
          </div>
        </section>
        <section className="setupsection google-settings">
          <GoogleSetup
            account={account}
            githubSignedIn={github.signedIn}
            teamSetupLoaded={teamSetupLoaded}
            onConfigure={onGoogleConfigure}
            onSignIn={onGoogleSignIn}
            onSignOut={onGoogleSignOut}
            onHelp={onGoogleHelp}
          />
        </section>
        {project.gitSource && (
          <section className="setupsection">
            <h3>Repository</h3>
            <div className="repocard">
              <span className="repoicon">
                <Folder size={28} fill="currentColor" />
              </span>
              <div className="repodetails">
                <div className="reponame">
                  <span className="repotitle">
                    <span className="repoowner">{project.gitSource.repository.split('/')[0]}/</span>
                    {project.gitSource.repository.split('/')[1]}
                  </span>
                  <span className="repobranch" style={{ color: 'var(--branch-color)' }}>
                    <BranchGlyph />
                    {project.gitSource.branch}
                  </span>
                </div>
                <span className="repopath">{project.gitSource.assembly}</span>
              </div>
            </div>
            <label className="togglerow">
              <input
                type="checkbox"
                checked={project.gitSource.autoUpdate}
                onChange={(e) => onAuto(e.target.checked)}
              />
              Check for CAD updates automatically
            </label>
            {!!project.sourceWarnings?.length && (
              <details className="source-notes">
                <summary>Import notes ({project.sourceWarnings.length})</summary>
                <ul>
                  {project.sourceWarnings.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
        <TeamSyncSettings />
        <section className="setupsection settingsplit">
          <div className="settingtext">
            <h3>Appearance</h3>
            <p className="muted">Match your computer’s theme, or choose your own.</p>
          </div>
          <FilterBar
            ariaLabel="App appearance"
            value={theme}
            onChange={onTheme}
            options={[
              { value: 'system', label: 'System' },
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
            ]}
          />
        </section>
        <section className="setupsection settingsplit">
          <div className="settingtext">
            <h3>Units</h3>
          </div>
          <FilterBar
            ariaLabel="Display units"
            value={units}
            onChange={setUnits}
            options={[
              { value: 'imperial', label: 'Imperial' },
              { value: 'metric', label: 'Metric' },
            ]}
          />
        </section>
        <section className="setupsection settingsplit">
          <div className="settingtext">
            <h3>Tapered parts</h3>
            {teamTaper !== undefined && (
              <p className="muted">
                {teamTaper === null && 'Profiles vary by part. '}Changes apply to this team assembly.
              </p>
            )}
          </div>
          <FilterBar
            ariaLabel="Tapered part profile"
            value={teamTaper === undefined ? taper : teamTaper}
            onChange={onTaper}
            options={[
              { value: 'larger', label: 'Keep larger' },
              { value: 'smaller', label: 'Keep smaller' },
              { value: 'side', label: 'Export side view' },
            ]}
          />
        </section>
        <section className="setupsection settingsplit spare-setting">
          <div className="settingtext">
            <h3>Spare amount</h3>
            <p className="muted">Default per material group</p>
          </div>
          <QuantityInput label="Spare amount" min={0} max={1000} value={spare} onCommit={onSpare} />
        </section>
        {import.meta.env.DEV && <SplashGallery theme={theme} onPreview={onPreview} />}
      </div>
    </section>
  );
}
