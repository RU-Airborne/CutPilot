import type { CutHistory, GitCommit, Part, Project, RecordedCut } from './types';
import { sheetPartKey } from './sheets';

// Merges give the resulting stock group a new ID. Keep its predecessors' history
// without mixing in other material groups that happen to have the same CAD name.
function predecessorIds(history: CutHistory[], partId: string) {
  const parents = new Map<string, string[]>();
  for (const h of history) {
    if (h.reason !== 'merged' && !h.successorId) continue;
    const target =
      h.successorId ||
      h.mergedInto ||
      (h.id.startsWith('merge:') && h.id.endsWith(':' + h.partId) ? h.id.slice(6, -1 - h.partId.length) : '');
    if (target) parents.set(target, [...(parents.get(target) ?? []), h.partId]);
  }
  const ids = new Set<string>(),
    pending = [partId];
  while (pending.length) {
    const id = pending.pop()!;
    if (ids.has(id)) continue;
    ids.add(id);
    pending.push(...(parents.get(id) ?? []));
  }
  return ids;
}

export type HistoryItem =
  | { type: 'commit'; id: string; at: string; commit?: GitCommit; sha?: string; archives: CutHistory[] }
  | { type: 'cut'; id: string; at: string; event: RecordedCut }
  | { type: 'merge'; id: string; at: string; archives: CutHistory[] }
  | { type: 'balance'; id: string; at: string; name: string; count: number; inherited?: boolean };

export function historyItems(project: Project, commits: GitCommit[], part?: Part, file?: string) {
  const archives = project.cutHistory ?? [];
  const ids = part ? predecessorIds(archives, part.id) : undefined;
  const matches = (id: string) => !ids || ids.has(id);
  const items: HistoryItem[] = [],
    groups = new Map<string, CutHistory[]>();
  for (const h of archives) {
    if (!matches(h.partId)) continue;
    const key =
      h.reason === 'merged' ? h.mergedInto || h.id.slice(0, -h.partId.length - 1) : h.commit || h.id;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  const visible = new Map<string, GitCommit>();
  if (!file) {
    for (const commit of project.recordedCommits ?? []) visible.set(commit.sha, commit);
    const head = project.gitSource?.head;
    if (head) visible.set(head.sha, head);
  }
  for (const commit of commits) visible.set(commit.sha, commit);
  for (const [key, rows] of groups) {
    const first = rows[0];
    if (first.reason === 'merged') {
      items.push({ type: 'merge', id: 'merge:' + key, at: first.at, archives: rows });
    } else if (!file || visible.has(key)) {
      const commit = visible.get(key);
      items.push({
        type: 'commit',
        id: 'commit:' + key,
        at: commit?.date || first.at,
        commit,
        sha: first.commit,
        archives: rows,
      });
      visible.delete(key);
    }
  }
  for (const commit of visible.values())
    items.push({
      type: 'commit',
      id: 'commit:' + commit.sha,
      at: commit.date,
      commit,
      sha: commit.sha,
      archives: [],
    });

  const totals = new Map<string, number>();
  for (const event of project.cutEvents ?? []) {
    if (!matches(event.partId)) continue;
    items.push({ type: 'cut', id: 'cut:' + event.id, at: event.at, event });
    const key = sheetPartKey(event.partId, event.revision);
    totals.set(key, (totals.get(key) ?? 0) + event.delta);
  }
  // Older workspaces and newly linked trackers may only know the starting total.
  for (const p of part ? [part] : project.parts) {
    if (p.subassemblyCut)
      items.push({
        type: 'balance',
        id: 'subassemblies:' + p.id,
        at: '',
        name: p.name,
        count: p.subassemblyCut,
        inherited: true,
      });
    const count = p.cut - (p.subassemblyCut ?? 0) - (totals.get(sheetPartKey(p.id, p.revision)) ?? 0);
    if (count > 0) items.push({ type: 'balance', id: 'balance:' + p.id, at: '', name: p.name, count });
  }
  return items.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}
