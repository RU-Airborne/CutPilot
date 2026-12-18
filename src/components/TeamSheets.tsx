import { useEffect, useState } from 'react';
import { ExternalLink, FileSpreadsheet, Link2, Plus, RefreshCw, Unplug, Upload } from 'lucide-react';
import { assemblyPending } from '../github';
import { withMaterials } from '../materials';
import { applySheetSnapshot, sheetPartKey, withRepositorySheet } from '../sheets';
import { reportPreview, reportSeed } from '../teamReport';
import type { GoogleStatus, Project } from '../types';
import type { useSheetSync } from '../useSheetSync';
import GoogleSetup from './GoogleSetup';
import { useTrackerPreview } from './TrackerPreview';

export type SheetControls = ReturnType<typeof useSheetSync> & {
  account: GoogleStatus;
  teamSetupLoaded: boolean;
  onAccount: (account: GoogleStatus) => void;
  onNotice: (message: string) => void;
  run: (label: string, work: () => Promise<void>) => Promise<void>;
};

type Props = SheetControls & {
  project: Project;
  setProject: React.Dispatch<React.SetStateAction<Project>>;
  githubSignedIn: boolean;
  githubBusy: boolean;
  issue: string;
};

export default function TeamSheets({
  project,
  setProject,
  githubSignedIn,
  githubBusy,
  account,
  onAccount,
  teamSetupLoaded,
  run,
  onNotice,
  sync,
  syncing,
  syncError,
  lastSync,
  issue,
}: Props) {
  const api = window.cutpilot!;
  const { gitSource: source, googleSheet: linked, teamSheetId: shared, teamBase: team } = project;
  const pending = (project.pendingCuts?.length ?? 0) + (project.pendingPartUpdates?.length ?? 0);
  const sharedUrl = shared ? 'https://docs.google.com/spreadsheets/d/' + shared + '/edit' : '';
  const [draft, setDraft] = useState(project.trackerUrl || '');
  const url = linked?.url || sharedUrl || draft;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const { setPreview, previewDialog } = useTrackerPreview(project, setProject, onNotice);
  useEffect(() => {
    setConfirmUnlink(false);
    setError('');
    setDraft(project.trackerUrl || '');
  }, [shared, linked?.spreadsheetId]);
  const missing =
    linked && source
      ? project.parts.filter(
          (p) => p.included && !p.sourceStale && !linked.keys.includes(sheetPartKey(p.id, p.revision))
        ).length
      : 0;
  const canLink = account.signedIn && !assemblyPending(project) && project.parts.some((p) => p.included);
  const repository = !!source && githubSignedIn;
  const disabled = githubBusy || syncing || !!pending;
  const warning = error || issue || (linked && syncError);
  const connected = !!(linked || shared) && account.signedIn;
  const status = syncing
    ? 'Syncing…'
    : pending
      ? pending + ' pending'
      : connected
        ? 'Connected'
        : linked || shared
          ? 'Sign in'
          : 'Not linked';

  function action(label: string, work: () => Promise<void>) {
    setError('');
    setBusy(label);
    return run(label, async () => {
      try {
        await work();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy('');
      }
    });
  }
  function open(link: string) {
    return action('Opening link…', () => api.openLink(link));
  }
  async function share(id: string) {
    if (repository && id !== shared) await api.productionSetSheet(source, shared ?? null, id);
  }
  function connect(create = false) {
    return action(create ? 'Creating spreadsheet…' : 'Linking spreadsheet…', async () => {
      const snapshot = create
        ? await api.googleCreate(withMaterials(project))
        : await api.googleConnect(url, withMaterials(project));
      // Keep a newly created file available for retry if GitHub is temporarily unavailable.
      setDraft(snapshot.link.url);
      await share(snapshot.link.spreadsheetId);
      setProject((p) =>
        applySheetSnapshot(
          repository ? withRepositorySheet(p, snapshot.link.spreadsheetId) : p,
          snapshot,
          true
        )
      );
      onNotice('Linked to ' + snapshot.link.title + '.');
    });
  }
  function publishLink() {
    return action('Sharing spreadsheet link…', async () => {
      await share(linked!.spreadsheetId);
      setProject((p) => withRepositorySheet(p, linked!.spreadsheetId));
    });
  }
  function disconnect() {
    return action('Unlinking spreadsheet…', async () => {
      if (source && shared) await api.productionSetSheet(source, shared, null);
      setProject((p) => withRepositorySheet(p, undefined));
      setDraft('');
      setConfirmUnlink(false);
      onNotice('Spreadsheet unlinked.');
    });
  }
  function report(read: boolean) {
    return action(read ? 'Reading cutting report…' : 'Publishing cutting report…', async () => {
      const result = await api.googleReport(url, withMaterials(project), read);
      setDraft(result.url);
      if (result.rows) {
        const proposed = reportPreview(project, result);
        setPreview({
          ...proposed,
          base: project,
          sourceRows: result.rows,
          sourceWarnings: [],
          useStatus: false,
        });
      } else {
        await share(result.spreadsheetId);
        setProject((p) => ({
          ...withRepositorySheet(p, result.spreadsheetId),
          reportSeed: reportSeed(project, result),
        }));
        onNotice('Published cutting report.');
      }
    });
  }
  function upload() {
    return action('Uploading part list…', async () => {
      if (!(await sync())) throw new Error('Sync pending cuts before uploading part details.');
      const snapshot = await api.googleUpload(linked!, withMaterials(project));
      setProject((p) =>
        p.googleSheet?.spreadsheetId === linked!.spreadsheetId ? applySheetSnapshot(p, snapshot) : p
      );
      onNotice('Part list uploaded.');
    });
  }
  return (
    <section id="sheet-panel" className="sync-section team-sheets" aria-labelledby="team-sheets">
      <div className="sync-heading">
        <FileSpreadsheet size={18} />
        <h3 id="team-sheets">Google Sheets</h3>
        <span className={'sync-badge' + (connected ? ' connected' : '')}>{status}</span>
      </div>
      <fieldset disabled={!!busy}>
        <GoogleSetup
          compact
          account={account}
          githubSignedIn={githubSignedIn}
          teamSetupLoaded={teamSetupLoaded}
          onConfigure={() =>
            void action('Choosing client…', async () => onAccount(await api.googleConfigure()))
          }
          onSignIn={() =>
            void action('Waiting for Google sign-in…', async () => onAccount(await api.googleSignIn()))
          }
          onHelp={(link) => void open(link)}
        />
        {linked ? (
          <div className="sheet-name">
            <strong>{[linked.title, linked.tabTitle].filter(Boolean).join(' / ')}</strong>
            {lastSync && (
              <small>
                Updated{' '}
                {new Date(lastSync).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit' })}
              </small>
            )}
          </div>
        ) : (
          <>
            {!shared && (
              <p className="tracker-help">
                Use a spreadsheet you can edit.{source && ' Each branch has its own tab.'}
              </p>
            )}
            <label className="sheet-url">
              {shared ? 'Repository spreadsheet' : 'Spreadsheet link'}
              <input
                type="url"
                aria-label="Google Sheets link"
                placeholder="https://docs.google.com/spreadsheets/d/…"
                readOnly={!!shared}
                value={url}
                onChange={(e) => setDraft(e.target.value)}
              />
            </label>
          </>
        )}
        {!shared && repository && (
          <p>
            {linked
              ? 'Only this project is linked. Share the link to connect everyone in the repository.'
              : 'Linking saves the link for everyone in this repository. Google controls access.'}
          </p>
        )}
        {source && !githubSignedIn && !shared && (
          <p>Sign in to GitHub to share the link with this repository.</p>
        )}
        {shared && !team && !linked && canLink && githubSignedIn && !githubBusy && !warning && (
          <p>No matching rows yet. Add this assembly to start tracking it on the branch tab.</p>
        )}
        {team && shared && <p>Preview edits before publishing the latest counts from GitHub.</p>}
        <div className="sync-actions">
          {(linked || shared) && (
            <button onClick={() => open(url)}>
              <ExternalLink size={14} />
              Open sheet
            </button>
          )}
          {team ? (
            <>
              <button disabled={!account.signedIn || !url.trim() || disabled} onClick={() => report(true)}>
                Preview edits
              </button>
              <button
                className="primary"
                disabled={!canLink || !repository || disabled}
                onClick={() => report(false)}
              >
                {url.trim() ? 'Publish report' : 'Create report'}
              </button>
            </>
          ) : linked ? (
            <>
              <button disabled={syncing || !account.signedIn} onClick={() => void sync()}>
                <RefreshCw size={14} className={syncing ? 'spin' : ''} />
                Refresh
              </button>
              <button disabled={githubBusy || syncing || !account.signedIn} onClick={upload}>
                <Upload size={14} />
                Upload part list
              </button>
              {repository && !shared && (
                <button className="primary" disabled={disabled} onClick={publishLink}>
                  <Link2 size={14} />
                  Share link
                </button>
              )}
            </>
          ) : (
            <>
              <button
                className="primary"
                disabled={!canLink || disabled || !url.trim()}
                onClick={() => connect()}
              >
                <Link2 size={14} />
                {shared ? 'Add assembly to sheet' : 'Link spreadsheet'}
              </button>
              {!shared && (
                <button disabled={!canLink || disabled} onClick={() => connect(true)}>
                  <Plus size={14} />
                  {repository ? 'Create repo spreadsheet' : 'Create spreadsheet'}
                </button>
              )}
            </>
          )}
          {(linked || shared) && !confirmUnlink && (
            <button
              className="subtle"
              disabled={disabled || (!!shared && !githubSignedIn)}
              title={
                pending
                  ? 'Sync pending changes before unlinking'
                  : shared
                    ? 'Remove this link for everyone in the repository'
                    : 'Remove this local link'
              }
              onClick={() => (shared ? setConfirmUnlink(true) : void disconnect())}
            >
              <Unplug size={14} />
              Unlink
            </button>
          )}
        </div>
        {confirmUnlink && (
          <div className="unlink-confirm">
            <p>
              Remove this link for everyone in {source?.repository}? The spreadsheet and its data will stay in
              Google Drive.
            </p>
            <div className="sync-actions">
              <button onClick={() => setConfirmUnlink(false)}>Cancel</button>
              <button disabled={disabled || !githubSignedIn} onClick={disconnect}>
                Unlink for everyone
              </button>
            </div>
          </div>
        )}
        {!!missing && (
          <p>
            {missing} updated {missing === 1 ? 'part is' : 'parts are'} missing. Upload the part list to add
            them.
          </p>
        )}
      </fieldset>
      {busy && (
        <p role="status">
          {busy}
          {busy === 'Waiting for Google sign-in…' && (
            <button onClick={() => api.googleCancelSignIn()}>Cancel sign-in</button>
          )}
        </p>
      )}
      {warning && (
        <p role="alert" className="github-error">
          {warning}
        </p>
      )}
      {previewDialog}
    </section>
  );
}
