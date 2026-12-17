import { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, GitCommitHorizontal, Layers, Scissors, X } from 'lucide-react';
import { historyItems, type HistoryItem } from '../history';
import type { CutHistory as Archive, GitCommit, Part, Project } from '../types';
import { shortId } from '../shortId';
import { materialColor } from '../materials';
import { UserAvatar } from './UserAvatar';

const fullTime = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'medium' });
const shortDate = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
const shortTime = new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit' });
function When({ at }: { at: string }) {
  if (!at) return null;
  const date = new Date(at);
  return (
    <time dateTime={at} title={fullTime.format(date)}>
      {shortDate.format(date)} · {shortTime.format(date)}
    </time>
  );
}

function PreviousTotals({ archives }: { archives: Archive[] }) {
  return (
    <details className="history-totals">
      <summary>
        Previous cut totals <b>{archives.length}</b>
      </summary>
      <table>
        <thead>
          <tr>
            <th>Part</th>
            <th>Material</th>
            <th>Revision</th>
            <th>Cut / total</th>
          </tr>
        </thead>
        <tbody>
          {archives.map((a) => (
            <tr key={a.id}>
              <th scope="row">
                {shortId(a.name)}
                {a.reason === 'removed' && <small>Removed from assembly</small>}
              </th>
              <td>
                {a.material ? (
                  <>
                    <i className="material-dot" style={{ background: materialColor(a.material) }} />
                    {a.material}
                  </>
                ) : (
                  '—'
                )}
              </td>
              <td>
                <code>{shortId(a.revision) || '—'}</code>
              </td>
              <td className={a.cut >= a.required + a.spare ? 'complete' : ''}>
                <b>{a.cut}</b> / {a.required + a.spare}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Entry({ item, repository }: { item: HistoryItem; repository?: string }) {
  if (item.type === 'commit') {
    const { commit, sha, archives } = item;
    const [subject, ...body] = shortId(commit?.message || 'CAD revision recorded').split(/\r?\n/);
    const detail = body.join('\n').trim();
    const url = repository && sha && 'https://github.com/' + repository + '/commit/' + sha;
    return (
      <li className="history-entry">
        {commit ? (
          <UserAvatar name={commit.author} image={commit.avatar} size={32} />
        ) : (
          <GitCommitHorizontal size={24} />
        )}
        <div>
          <strong>{subject || 'Untitled commit'}</strong>
          <div className="history-meta">
            {commit && (
              <span>
                {commit.author}
                {commit.login && commit.login !== commit.author && ' (@' + commit.login + ')'}
              </span>
            )}
            <When at={item.at} />
            {url ? (
              <a
                href={url}
                onClick={(e) => {
                  if (window.cutpilot) {
                    e.preventDefault();
                    void window.cutpilot.openLink(url);
                  }
                }}
                target="_blank"
                rel="noreferrer"
              >
                {sha!.slice(0, 7)} <ExternalLink size={11} />
              </a>
            ) : (
              sha && <code>{sha.slice(0, 7)}</code>
            )}
          </div>
          {detail && (
            <details>
              <summary>Commit message</summary>
              <p className="history-message">{detail}</p>
            </details>
          )}
          {archives.length > 0 && <PreviousTotals archives={archives} />}
        </div>
      </li>
    );
  }
  if (item.type === 'merge')
    return (
      <li className="history-entry">
        <Layers size={22} />
        <div>
          <strong>Material groups merged</strong>
          <div className="history-meta">
            <When at={item.at} />
          </div>
          <PreviousTotals archives={item.archives} />
        </div>
      </li>
    );
  if (item.type === 'balance')
    return (
      <li className="history-entry">
        <Scissors size={22} />
        <div>
          <strong>{shortId(item.name)}</strong>
          <div className="history-meta">
            {item.inherited ? 'From linked assemblies' : 'Starting count'} · {item.count}{' '}
            {item.count === 1 ? 'piece' : 'pieces'} cut
          </div>
        </div>
      </li>
    );
  const { event } = item,
    count = Math.abs(event.delta);
  return (
    <li className="history-entry">
      <Scissors size={22} />
      <div>
        <strong>{shortId(event.name)}</strong>
        <div>
          {count} {count === 1 ? 'piece' : 'pieces'} {event.delta > 0 ? 'cut' : 'removed from cut count'}
          {event.material && ' · ' + event.material}
        </div>
        <div className="history-meta">
          {event.by && <span>{event.by}</span>}
          <When at={event.at} />
          {event.revision && (
            <span>
              Rev <code>{shortId(event.revision)}</code>
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

type Filter = 'All' | 'Commits' | 'Cuts';

type Cursor = { refs: string[]; page: number };
function Timeline({
  project,
  part,
  scope,
  filter,
  signedIn,
  onSignIn,
}: {
  project: Project;
  part?: Part;
  scope: string;
  filter: Filter;
  signedIn: boolean;
  onSignIn: () => void;
}) {
  const repository = project.gitSource?.repository,
    branch = project.gitSource?.branch;
  const file = scope === 'repository' || scope === 'branch' ? undefined : scope;
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const seen = useRef(new Set<string>());
  const [cursor, setCursor] = useState<Cursor | null>(() =>
    branch ? { refs: scope === 'repository' ? [] : [branch], page: 1 } : null
  );
  const [attempt, retry] = useState(0),
    [error, setError] = useState('');
  const fetchCommits = filter !== 'Cuts' && signedIn && !!window.cutpilot?.githubHistory;
  useEffect(() => {
    if (!fetchCommits || !repository || !cursor) return;
    let active = true;
    setError('');
    const current = cursor,
      repo = repository,
      api = window.cutpilot!;
    async function loadPage() {
      if (!current.refs.length) {
        const heads = await api.githubBranchHeads(repo);
        if (!active) return;
        const ordered = [heads.find((h) => h.name === branch), ...heads];
        const refs = [...new Set(ordered.flatMap((h) => (h ? [h.sha] : [])))];
        setCursor(refs.length ? { refs, page: 1 } : null);
        return;
      }
      const [ref, ...otherHeads] = current.refs;
      const result = await api.githubHistory(repo, ref, file, current.page);
      if (!active) return;
      const fresh = result.commits.filter((commit) => {
        if (seen.current.has(commit.sha)) return false;
        seen.current.add(commit.sha);
        return true;
      });
      if (fresh.length) setCommits((old) => [...old, ...fresh]);
      if (result.hasMore) {
        setCursor({ refs: [result.headSha, ...otherHeads], page: current.page + 1 });
        return;
      }
      // Every ancestor of a fully read head is already in the timeline.
      const remaining = otherHeads.filter((sha) => !seen.current.has(sha));
      setCursor(remaining.length ? { refs: remaining, page: 1 } : null);
    }
    void loadPage().catch((e) => {
      if (active) setError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      active = false;
    };
  }, [fetchCommits, repository, branch, file, cursor, attempt]);
  const items = useMemo(
    () =>
      historyItems(project, commits, part, file).filter(
        (i) => filter === 'All' || (filter === 'Commits' ? i.type === 'commit' : i.type !== 'commit')
      ),
    [project, commits, part, file, filter]
  );
  const loading = fetchCommits && cursor && !error;
  return (
    <div className="history-scroll">
      {filter !== 'Cuts' && repository && !signedIn && (
        <p className="history-notice">
          Showing history saved in this project. <button onClick={onSignIn}>Sign in to GitHub</button> to load
          branch commits.
        </p>
      )}
      {filter !== 'Cuts' && error && (
        <div role="alert" className="history-notice">
          {shortId(error)} <button onClick={() => retry((n) => n + 1)}>Retry</button>
        </div>
      )}
      {items.length > 0 ? (
        <ol className="history-list">
          {items.map((item) => (
            <Entry key={item.id} item={item} repository={repository} />
          ))}
        </ol>
      ) : (
        !loading &&
        (!error || filter === 'Cuts') && (
          <p className="history-empty">
            {filter === 'Commits'
              ? repository
                ? 'No commits recorded for this view.'
                : 'This project has no linked GitHub repository.'
              : filter === 'Cuts'
                ? 'No cuts recorded.'
                : 'No history recorded yet.'}
          </p>
        )
      )}
      {loading && (
        <p className="history-notice" role="status">
          {commits.length ? 'Loading older commits…' : 'Loading commits…'}
        </p>
      )}
    </div>
  );
}

export default function CutHistory({
  project,
  partId,
  signedIn,
  onSignIn,
  onClose,
}: {
  project: Project;
  partId?: string;
  signedIn: boolean;
  onSignIn: () => void;
  onClose: () => void;
}) {
  const part = partId ? project.parts.find((p) => p.id === partId) : undefined;
  const [scope, setScope] = useState(part ? 'branch' : 'repository'),
    [filter, setFilter] = useState<Filter>('All');
  const files = part?.git ? [...new Set([part.git.path, ...part.git.files])] : [];
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="modal cut-history-dialog"
      onCancel={onClose}
      aria-labelledby="history-title"
    >
      <div className="settings-heading">
        <div>
          <h2 id="history-title">{part ? 'Part history' : 'Project history'}</h2>
          <p className="history-context">
            {part ? part.name : project.name}
            {project.gitSource && ' · ' + project.gitSource.branch}
          </p>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Close history">
          <X size={18} />
        </button>
      </div>
      <div className="history-filters" role="group" aria-label="History filter">
        {(['All', 'Commits', 'Cuts'] as const).map((f) => (
          <button key={f} aria-pressed={f === filter} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
        {project.gitSource && filter !== 'Cuts' && (
          <select aria-label="Commit scope" value={scope} onChange={(e) => setScope(e.currentTarget.value)}>
            <option value="repository">All branches</option>
            <option value="branch">All commits on {project.gitSource.branch}</option>
            {!!files.length && (
              <optgroup label={'Files on ' + project.gitSource.branch}>
                {files.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
      </div>
      <Timeline
        key={JSON.stringify([project.gitSource?.repository, project.gitSource?.branch, scope])}
        project={project}
        part={part}
        scope={scope}
        filter={filter}
        signedIn={signedIn}
        onSignIn={onSignIn}
      />
    </dialog>
  );
}
