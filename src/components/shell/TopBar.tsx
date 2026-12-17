// Adapted from SolidLocker TopBar. Save writes CutPilot projects, never CAD files.
import { History, RefreshCw, Save } from 'lucide-react';
import { AssemblySelect } from './AssemblySelect';
import type { GitSelection, GitHubStatus, Project, RecentProject } from '../../types';
import { needsPreparation } from '../../github';
import type { useProjectBranches } from '../../useProjectBranches';
import { GlassSelect } from '../GlassSelect';
import { ProjectMenu } from './ProjectMenu';
import { SyncChip } from './SyncChip';
export function TopBar({
  children,
  branches,
  project,
  account,
  recent,
  busy,
  checking,
  preparing,
  error,
  onCheck,
  onAuto,
  onBranch,
  onAssembly,
  onHistory,
  onSave,
  onPick,
  onForget,
  onImport,
  onOpen,
  onGitHub,
  onSignIn,
  onSaveAs,
  onBom,
  onShowFolder,
}: {
  children?: React.ReactNode;
  branches: ReturnType<typeof useProjectBranches>;
  project: Project;
  account: GitHubStatus;
  recent: RecentProject[];
  busy: boolean;
  checking: boolean;
  preparing: boolean;
  error: string;
  onCheck: () => void;
  onAuto: (enabled: boolean) => void;
  onBranch: (name: string) => void;
  onAssembly: (selection: GitSelection) => void;
  onHistory: () => void;
  onSave: () => void;
  onPick: (entry: RecentProject) => void;
  onForget: (id: string) => void;
  onImport: () => void;
  onOpen: () => void;
  onGitHub: () => void;
  onSignIn: () => void;
  onSaveAs: () => void;
  onBom: () => void;
  onShowFolder: () => void;
}) {
  const source = project.gitSource;
  const branchError = branches.error;
  return (
    <header className="ghbar">
      <nav className="crumbs" aria-label="Project, branch and model">
        <ProjectMenu
          {...{
            project,
            recent,
            onPick,
            onForget,
            onImport,
            onOpen,
            onGitHub,
            onSignIn,
            onSaveAs,
            onBom,
            onShowFolder,
          }}
          disabled={busy || preparing}
        />
        {source && (
          <>
            <span className="crumbsep" aria-hidden="true">
              ›
            </span>
            <GlassSelect
              glyph="branch"
              className="branchselect"
              value={source.branch}
              options={branches.options}
              ariaLabel="Current branch"
              title={branchError || 'Switch branch · ' + source.branch}
              disabled={busy || preparing || !account.signedIn}
              onChange={onBranch}
            />
            <span className="crumbsep" aria-hidden="true">
              ›
            </span>
            <AssemblySelect
              source={source}
              recent={recent}
              signedIn={account.signedIn}
              disabled={busy || preparing}
              onChange={onAssembly}
            />
          </>
        )}
      </nav>
      <span className="spacer" />
      <button
        className="barbtn"
        disabled={busy || (!project.parts.length && !source)}
        title="Save a local .cutpilot project file (Ctrl+S)"
        onClick={onSave}
      >
        <Save size={15} />
        Save
      </button>
      {children}
      <button
        className="barbtn history-button"
        title="Project history"
        aria-label="Project history"
        onClick={onHistory}
      >
        <History size={15} />
        History
      </button>
      {source && (
        <>
          <button
            className="checkbtn"
            onClick={onCheck}
            disabled={busy || checking || preparing || !account.signedIn}
            title="Check GitHub now"
            aria-label="Check GitHub now"
          >
            <RefreshCw size={16} className={checking || preparing ? 'spin' : ''} />
          </button>
          <SyncChip
            signedIn={account.signedIn}
            needsPreparation={needsPreparation(project)}
            canPrepare={account.canPrepare}
            error={error || branchError}
            preparing={preparing}
            checking={checking}
            autoUpdate={source.autoUpdate}
            lastFetchAt={source.checkedAt ? Date.parse(source.checkedAt) : null}
            onSyncNow={onCheck}
            onAuto={onAuto}
            onSignIn={onSignIn}
          />
        </>
      )}
      {(busy || preparing) && <div className="topbar-progress" aria-hidden="true" />}
    </header>
  );
}
