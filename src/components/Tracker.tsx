import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Upload,
  X,
  Plus,
  Link2,
  RefreshCw,
  Unplug,
} from 'lucide-react';
import GoogleSetup from './GoogleSetup';
import InspectorSlot from './InspectorSlot';
import { previewTracker, trackerSourceWarnings } from '../tracker';
import { reportSeed, reportPreview } from '../teamReport';
import type { GoogleStatus, Part, Project, SheetSnapshot, TrackerRow } from '../types';
import { ready } from '../model';
import { assemblyPending } from '../github';
import { spareCount, targetCount, quantityComplete } from '../quantities';
import { materialColor } from '../materials';
import { stockThickness, thicknessLabel } from '../stock';
import { useUnits } from '../units';
import GroupedPartRows, { PartTableLink } from './GroupedPartRows';
import CutStatus from './CutStatus';
import { sheetPartKey, setCutCount } from '../sheets';
import QueueSearch, { matchesPart } from './QueueSearch';
import TrackerEntry from './TrackerEntry';

type Preview = ReturnType<typeof previewTracker> & {
  base: Project;
  sourceRows: TrackerRow[];
  sourceWarnings: string[];
  useStatus: boolean;
};
interface Props {
  project: Project;
  onChange: (project: Project) => void;
  selected: string;
  onSelect: (id: string) => void;
  onReview: (id: string) => void;
  onCut: (part: Part, count: number) => void;
  onComment: (part: Part, notes: string) => void;
  run: (label: string, work: () => Promise<void>) => Promise<void>;
  onNotice: (message: string) => void;
  account: GoogleStatus;
  githubSignedIn?: boolean;
  onAccount: (account: GoogleStatus) => void;
  onSnapshot: (snapshot: SheetSnapshot, metadata?: boolean) => void;
  sync: () => Promise<boolean>;
  syncing: boolean;
  syncError: string;
  lastSync: string;
  onSheetDraft?: (url: string) => void;
  onDisconnect: () => void;
}
function api() {
  if (!window.cutpilot) throw new Error('Open the CutPilot desktop app to use this action.');
  return window.cutpilot;
}

function ImportPreview({
  preview,
  onApply,
  onClose,
  onUseStatus,
}: {
  preview: Preview;
  onApply: () => void;
  onClose: () => void;
  onUseStatus: (use: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const rowCount = `${preview.changes.length} ${preview.changes.length === 1 ? 'row' : 'rows'}`;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal tracker-preview"
      onCancel={onClose}
      aria-labelledby="tracker-preview-title"
    >
      <div className="settings-heading">
        <h2 id="tracker-preview-title">Import tracker</h2>
        <button onClick={onClose} aria-label="Close import preview">
          <X size={16} />
        </button>
      </div>
      <p>{rowCount} will change. Counts replace the local values shown below.</p>
      {preview.sourceRows.some(
        (r) => r.cut === undefined && r.cutStatus?.toLowerCase() === 'cut successfully'
      ) && (
        <label className="checkbox status-import">
          <input
            type="checkbox"
            checked={preview.useStatus}
            onChange={(e) => onUseStatus(e.target.checked)}
          />
          Treat “Cut Successfully” as all required pieces cut, excluding spares
        </label>
      )}
      <div className="tracker-table-wrap">
        <table className="tracker-table">
          <thead>
            <tr>
              <th>Part</th>
              <th>Required</th>
              <th>Spare</th>
              <th>Cut</th>
              <th>Other changes</th>
            </tr>
          </thead>
          <tbody>
            {preview.changes.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>
                  {c.before.quantity} → {c.after.quantity}
                </td>
                <td>
                  {spareCount(c.before)} → {spareCount(c.after)}
                </td>
                <td>
                  {c.before.cut} → {c.after.cut}
                </td>
                <td>
                  {(
                    [
                      'name',
                      'pdfUrl',
                      'material',
                      'stockThickness',
                      'notes',
                      'reviewed',
                      'subsystem',
                      'cadFile',
                      'cadUrl',
                      'cutDate',
                    ] as const
                  )
                    .filter((key) => c.before[key] !== c.after[key])
                    .map(
                      (key) =>
                        ({
                          name: 'Label → ' + c.after.name,
                          pdfUrl: 'Lasercut File',
                          material: 'Material → ' + c.after.material,
                          stockThickness: 'Thickness → ' + c.after.stockThickness + ' mm',
                          notes: 'Comments → ' + (c.after.notes || '(cleared)'),
                          reviewed: 'Readiness',
                          subsystem: 'Subsystem',
                          cadFile: 'CAD file',
                          cadUrl: 'CAD link',
                          cutDate: 'Date cut',
                        })[key]
                    )
                    .join(', ') || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!preview.warnings.length && (
        <ul className="tracker-warnings">
          {preview.warnings.map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ul>
      )}
      <div className="modal-actions">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!preview.changes.length} onClick={onApply}>
          Apply {rowCount}
        </button>
      </div>
    </dialog>
  );
}

export default function Tracker({
  project,
  onChange,
  selected,
  onSelect,
  onReview,
  onCut,
  onComment,
  run,
  onNotice,
  account,
  githubSignedIn,
  onAccount,
  onSnapshot,
  sync,
  syncing,
  syncError,
  lastSync,
  onDisconnect,
  onSheetDraft,
}: Props) {
  const { units } = useUnits();
  const panel = useRef<HTMLElement>(null);
  const repo = project.gitSource?.repository.toLowerCase();
  const repoKey = repo ? 'cutpilot.sheet.' + repo : '';
  const [preview, setPreview] = useState<Preview | null>(null);
  const team = !!project.teamBase;
  const reportUrl = project.teamSheetId
    ? 'https://docs.google.com/spreadsheets/d/' + project.teamSheetId + '/edit'
    : '';
  const [url, setUrl] = useState(
    () => reportUrl || project.trackerUrl || (repoKey && localStorage.getItem(repoKey)) || ''
  );
  function editLink(value: string) {
    setUrl(value);
    onSheetDraft?.(value);
  }
  useEffect(() => {
    if (!project.googleSheet && reportUrl)
      setUrl((current) => (current.startsWith(reportUrl + '#gid=') ? current : reportUrl));
  }, [reportUrl, project.googleSheet?.spreadsheetId]);
  useEffect(() => {
    if (!repoKey || !project.googleSheet) return;
    const link = `https://docs.google.com/spreadsheets/d/${project.googleSheet.spreadsheetId}/edit`;
    localStorage.setItem(repoKey, link);
    setUrl(link);
  }, [repoKey, project.googleSheet?.spreadsheetId]);
  const [query, setQuery] = useState(''),
    [showSheet, setShowSheet] = useState(false);
  const sheetDialog = useRef<HTMLDialogElement>(null),
    sheetButton = useRef<HTMLButtonElement>(null);
  const [sheetBusy, setSheetBusy] = useState(''),
    [sheetError, setSheetError] = useState('');
  useEffect(() => {
    if (showSheet) sheetDialog.current?.showModal();
  }, [showSheet]);
  function sheetAction(label: string, work: () => Promise<void>) {
    setSheetBusy(label);
    setSheetError('');
    return run(label, async () => {
      try {
        await work();
      } catch (error) {
        setSheetError(error instanceof Error ? error.message : String(error));
      } finally {
        setSheetBusy('');
      }
    });
  }
  const [queue, setQueue] = useState<'uncut' | 'cut'>('uncut');
  const included = project.parts.filter((p) => p.included),
    cut = included.filter(quantityComplete),
    uncut = included.filter((p) => !quantityComplete(p));
  const waitingForCad = assemblyPending(project),
    awaitingParts = waitingForCad && !project.parts.length;
  const part = project.parts.find((p) => p.id === selected);
  const visible = (queue === 'cut' ? cut : uncut).filter((p) => matchesPart(p, query));
  // Selecting a different part follows it. Editing the current count keeps the work queue in place.
  const lastSelection = useRef<string>();
  useEffect(() => {
    if (lastSelection.current === selected) return;
    lastSelection.current = selected;
    if (!part?.included) return;
    setQueue(quantityComplete(part) ? 'cut' : 'uncut');
    if (!matchesPart(part, query)) setQuery('');
  }, [part, selected, query]);
  useEffect(() => {
    panel.current?.querySelector('.part-data-row.selected')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, queue]);
  function pickQueue(next: 'uncut' | 'cut') {
    if (part && quantityComplete(part) !== (next === 'cut')) onSelect('');
    setQueue(next);
  }
  function editCell(id: string, field: 'cut' | 'comment') {
    onSelect(id);
    requestAnimationFrame(() => {
      const target = panel.current?.querySelector<HTMLElement>(
        field === 'comment' ? '#tracker-comment' : '.cut-counter input:not(:disabled)'
      );
      target?.focus();
      if (target instanceof HTMLInputElement) target.select();
    });
  }
  useEffect(() => setPreview(null), [project]);
  async function importFile() {
    await run('Reading tracker…', async () => {
      const result = await api().importTracker();
      if (!result) return;
      const sourceWarnings = [...trackerSourceWarnings(project.gitSource, result.source), ...result.warnings];
      const proposed = previewTracker(project, result.rows);
      setPreview({
        ...proposed,
        base: project,
        sourceRows: result.rows,
        sourceWarnings,
        useStatus: false,
        warnings: [...sourceWarnings, ...proposed.warnings],
      });
    });
  }
  async function exportFile() {
    await run('Exporting tracker…', async () => {
      const filename = await api().exportTracker(project);
      if (filename) onNotice(`Tracker saved: ${filename}`);
    });
  }
  async function open(url: string) {
    await sheetAction('Opening link…', () => api().openLink(url));
  }
  async function connect(create = false) {
    await sheetAction(create ? 'Creating Google spreadsheet…' : 'Linking Google spreadsheet…', async () => {
      const snapshot = create ? await api().googleCreate(project) : await api().googleConnect(url, project);
      sheetDialog.current?.close();
      onSnapshot(snapshot, true);
      onNotice(`Linked to ${snapshot.link.title}.`);
    });
  }
  async function report(read: boolean) {
    await sheetAction(read ? 'Reading cutting report…' : 'Publishing cutting report…', async () => {
      const result = await api().googleReport(reportUrl || url, project, read);
      setUrl(result.url);
      if (result.rows) {
        const proposed = reportPreview(project, result);
        sheetDialog.current?.close();
        setPreview({
          ...proposed,
          base: project,
          sourceRows: result.rows,
          sourceWarnings: [],
          useStatus: false,
        });
      } else {
        onChange({ ...project, teamSheetId: result.spreadsheetId, reportSeed: reportSeed(project, result) });
        sheetDialog.current?.close();
        onNotice('Published cutting report.');
      }
    });
  }
  async function upload() {
    await sheetAction('Uploading part list…', async () => {
      if (!(await sync())) throw new Error('Sync the pending cutting updates before uploading part details.');
      const snapshot = await api().googleUpload(project.googleSheet!, project);
      onSnapshot(snapshot);
      sheetDialog.current?.close();
      onNotice('Part list uploaded.');
    });
  }
  const pending = (project.pendingCuts?.length ?? 0) + (project.pendingPartUpdates?.length ?? 0),
    linked = project.googleSheet;
  const source = project.gitSource;
  const trackerTitle = linked
    ? [linked.title, linked.tabTitle].filter(Boolean).join(' / ')
    : source?.repository || 'Local project';
  const newRevisions =
    linked && project.gitSource
      ? project.parts.filter(
          (p) => p.included && !p.sourceStale && !linked.keys.includes(sheetPartKey(p.id, p.revision))
        ).length
      : 0;
  return (
    <section className="tracker-page cut-tracker" ref={panel}>
      <div className="tracker-browser">
        <div className="queue-toolbar">
          <div className="queue-filter">
            <div className="queue-tabs" role="tablist" aria-label="Cut status">
              <button
                role="tab"
                disabled={awaitingParts}
                aria-selected={queue === 'uncut'}
                onClick={() => pickQueue('uncut')}
              >
                <i className="queue-dot uncut" />
                Uncut {!awaitingParts && <b>{uncut.length}</b>}
              </button>
              <button
                role="tab"
                disabled={awaitingParts}
                aria-selected={queue === 'cut'}
                onClick={() => pickQueue('cut')}
              >
                <i className="queue-dot cut" />
                Cut {!awaitingParts && <b>{cut.length}</b>}
              </button>
            </div>
          </div>
          <QueueSearch value={query} onChange={setQuery} />
          <div className="tracker-header">
            <details className="queue-files">
              <summary>
                <ArrowDownUp size={16} />
                {linked ? 'Export' : 'Import & export'}
                <ChevronDown className="file-chevron" size={15} />
              </summary>
              <div className="file-actions">
                <button onClick={exportFile}>
                  <Upload size={15} />
                  Export XLSX
                </button>
                {!linked && (
                  <button onClick={importFile}>
                    <Download size={15} />
                    Import CSV / XLSX
                  </button>
                )}
              </div>
            </details>
            <button
              ref={sheetButton}
              className="sheet-trigger"
              aria-haspopup="dialog"
              aria-expanded={showSheet}
              title={trackerTitle}
              onClick={() => {
                setSheetError('');
                setShowSheet(true);
              }}
            >
              <FileSpreadsheet size={16} />
              Google Sheets
              <span className={syncError ? 'issue' : linked ? 'connected' : ''}>
                {team
                  ? 'Report'
                  : syncError
                    ? 'Sync issue'
                    : syncing
                      ? 'Syncing…'
                      : pending
                        ? `${pending} pending`
                        : linked
                          ? 'Connected'
                          : 'Connect'}
              </span>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        {showSheet && (
          <dialog
            ref={sheetDialog}
            id="sheet-panel"
            className="modal sheet-dialog"
            aria-labelledby="sheets-heading"
            onCancel={(event) => {
              if (sheetBusy) event.preventDefault();
            }}
            onClose={() => {
              setShowSheet(false);
              sheetButton.current?.focus();
            }}
          >
            <header>
              <div className="sheets-icon">
                <FileSpreadsheet size={23} />
              </div>
              <div>
                <h2 id="sheets-heading">Google Sheets</h2>
                <small>{trackerTitle}</small>
              </div>
              <button
                aria-label="Close Google Sheets"
                disabled={!!sheetBusy}
                onClick={() => sheetDialog.current?.close()}
              >
                <X size={17} />
              </button>
            </header>
            <fieldset disabled={!!sheetBusy}>
              <GoogleSetup
                compact
                account={account}
                githubSignedIn={githubSignedIn}
                onConfigure={() =>
                  void sheetAction('Choosing client…', async () => onAccount(await api().googleConfigure()))
                }
                onSignIn={() =>
                  void sheetAction('Waiting for Google sign-in…', async () =>
                    onAccount(await api().googleSignIn())
                  )
                }
                onHelp={(url) => void open(url)}
              />

              {team ? (
                <>
                  <p className="tracker-help">
                    CutPilot checks this tab every 15 seconds while signed in. Enter the new total in Pieces
                    cut (M on the formatted tracker). You can also edit material, thickness, required, spare
                    and comments. Leave formulas, labels and IDs alone. Preview edits before publishing.
                    Publishing replaces tracked values with the GitHub project.
                  </p>
                  <div className="tracker-connection">
                    {reportUrl ? (
                      <button onClick={() => open(url.startsWith(reportUrl + '#gid=') ? url : reportUrl)}>
                        Open spreadsheet
                      </button>
                    ) : (
                      <label>
                        Spreadsheet link (leave blank to create)
                        <input type="url" value={url} onChange={(e) => editLink(e.target.value)} />
                      </label>
                    )}
                    <button disabled={!account.signedIn || !(reportUrl || url)} onClick={() => report(true)}>
                      Preview edits
                    </button>
                    <button disabled={!account.signedIn || waitingForCad} onClick={() => report(false)}>
                      {reportUrl || url ? 'Publish report' : 'Create report'}
                    </button>
                  </div>
                </>
              ) : linked ? (
                <>
                  <div className="google-connected-actions">
                    <button onClick={() => open(linked.url)}>
                      <ExternalLink size={14} />
                      Open sheet
                    </button>
                    <button disabled={syncing || !account.signedIn} onClick={() => void sync()}>
                      <RefreshCw size={14} className={syncing ? 'spin' : ''} />
                      Refresh
                    </button>
                    <button disabled={syncing || !account.signedIn} onClick={upload}>
                      <Upload size={14} />
                      Upload part list
                    </button>
                    <button
                      className="subtle"
                      disabled={!!pending || syncing}
                      title={pending ? 'Sync pending changes before unlinking' : 'Keep this project locally'}
                      onClick={onDisconnect}
                    >
                      <Unplug size={14} />
                      Unlink
                    </button>
                  </div>
                  <p className={'sheet-sync-state ' + (syncError ? 'sync-error' : '')}>
                    {syncing
                      ? 'Syncing…'
                      : syncError ||
                        `${pending ? `${pending} updates pending · ` : ''}${lastSync ? `Updated ${new Date(lastSync).toLocaleTimeString('en-CA', { hour: '2-digit', minute: '2-digit' })}` : 'Connected'}`}
                  </p>
                  <p className="tracker-help">
                    Part names, cut counts, readiness changes and comments are sent automatically. Use Upload
                    part list to share other edits. On the formatted sheet, enter the total in Pieces cut (M).
                    Status and remaining update automatically. Date Cut updates after sync.
                  </p>
                  {!!newRevisions && (
                    <p className="github-error">
                      {newRevisions} updated {newRevisions === 1 ? 'part is' : 'parts are'} not in this sheet
                      yet. Rename a part, record a cut, mark ready, save a comment or upload the part list to
                      add them.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="tracker-help">
                    Use a spreadsheet you can edit. Linking applies shared names to matching parts.
                  </p>
                  <div className="tracker-connection">
                    <label>
                      Spreadsheet link
                      <input
                        type="url"
                        aria-label="Google Sheets link"
                        placeholder="https://docs.google.com/spreadsheets/d/…"
                        value={url}
                        onChange={(e) => editLink(e.target.value)}
                      />
                    </label>
                    <button
                      className={account.signedIn ? 'primary' : ''}
                      disabled={!included.length || !account.signedIn || !url.trim()}
                      onClick={() => connect()}
                    >
                      <Link2 size={15} />
                      Link spreadsheet
                    </button>
                    <button disabled={!included.length || !account.signedIn} onClick={() => connect(true)}>
                      <Plus size={15} />
                      {source ? 'Create repo spreadsheet' : 'Create spreadsheet'}
                    </button>
                  </div>
                </>
              )}
            </fieldset>
            {sheetBusy && (
              <p role="status">
                {sheetBusy}{' '}
                {sheetBusy === 'Waiting for Google sign-in…' && (
                  <button onClick={() => api().googleCancelSignIn()}>Cancel sign-in</button>
                )}
              </p>
            )}
            {sheetError && (
              <p role="alert" className="github-error">
                {sheetError}
              </p>
            )}
          </dialog>
        )}
        <div className="tracker-content">
          <div className="tracker-queue tracker-table-wrap">
            <table className="tracker-table production-table">
              <thead>
                <tr>
                  <th>Part</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th>Cut / total</th>
                  <th>Comments</th>
                </tr>
              </thead>
              <tbody key={queue}>
                <GroupedPartRows
                  parts={visible}
                  columns={5}
                  renderPart={(p, depth) => (
                    <tr
                      className={'part-data-row' + (selected === p.id ? ' selected' : '')}
                      key={p.id}
                      onClick={(event) => {
                        if (event.target instanceof Element && !event.target.closest('button'))
                          onSelect(p.id);
                      }}
                    >
                      <td>
                        <PartTableLink
                          part={p}
                          depth={depth}
                          onSelect={onSelect}
                          current={selected === p.id}
                        />
                      </td>
                      <td>
                        {!ready(p) && !p.cadUpdated && <span className="review-needed">Needs review · </span>}
                        <i className="material-dot" style={{ background: materialColor(p.material) }} />
                        {p.material || '—'}
                        <small className="stock-detail">{thicknessLabel(stockThickness(p), units)}</small>
                      </td>
                      <td>
                        <CutStatus part={p} waitingForCad={waitingForCad} />
                      </td>
                      <td>
                        <button
                          className="tracker-cell-button"
                          onClick={() => editCell(p.id, 'cut')}
                          aria-label={`Edit pieces cut for ${p.name}`}
                        >
                          {p.cut} / {targetCount(p)}
                        </button>
                      </td>
                      <td>
                        {p.notes && (
                          <button
                            className="tracker-cell-button comment-preview"
                            onClick={() => editCell(p.id, 'comment')}
                            aria-label={`Edit comments for ${p.name}`}
                            title={p.notes}
                          >
                            {p.notes}
                          </button>
                        )}
                      </td>
                    </tr>
                  )}
                />
                {!visible.length && (
                  <tr>
                    <td colSpan={5} className="queue-empty">
                      {awaitingParts ? (
                        'Waiting for the prepared part list'
                      ) : query ? (
                        <button onClick={() => setQuery('')}>No matches · Clear search</button>
                      ) : queue === 'cut' ? (
                        'No completed parts'
                      ) : (
                        'No unfinished parts'
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <InspectorSlot>
        {part && (
          <TrackerEntry
            key={JSON.stringify([part.id, part.revision])}
            part={part}
            waitingForCad={waitingForCad}
            onClose={() => onSelect('')}
            onReview={() => onReview(part.id)}
            onCut={(count) => onCut(part, count)}
            onComment={(notes) => onComment(part, notes)}
          />
        )}
      </InspectorSlot>
      {preview && (
        <ImportPreview
          preview={preview}
          onClose={() => setPreview(null)}
          onUseStatus={(useStatus) => {
            const next = previewTracker(preview.base, preview.sourceRows, useStatus);
            setPreview({
              ...preview,
              ...next,
              useStatus,
              warnings: [...preview.sourceWarnings, ...next.warnings],
            });
          }}
          onApply={() => {
            if (preview.base !== project) {
              setPreview(null);
              return;
            }
            let changed = preview.project;
            if (team) {
              // File and report imports are snapshots. Record their changes as deltas
              // so a retry or a simultaneous cut on a different machine stays safe.
              for (const { id, before, after } of preview.changes) {
                if (before.cut === after.cut) continue;
                const prior = {
                  ...changed,
                  parts: changed.parts.map((p) => (p.id === id ? { ...p, cut: before.cut } : p)),
                };
                changed = setCutCount(prior, id, after.cut);
              }
            }
            onChange(changed);
            onNotice(`Imported ${preview.changes.length} tracker rows.`);
            setPreview(null);
          }}
        />
      )}
    </section>
  );
}
