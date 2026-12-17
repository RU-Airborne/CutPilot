const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { resolveGit, run } = require('./github-auth.cjs');
const sha = (buffer, algorithm = 'sha256') => crypto.createHash(algorithm).update(buffer).digest('hex');
const CAD =
  /\.(sldprt|sldasm|slddrw|sldlfp|sldblk|sldmat|step|stp|iges|igs|x_t|x_b|dxf|dwg|xlsx|xls|csv|txt|xml)$/i;
function repository(value) {
  if (typeof value !== 'string' || value.length > 2048)
    throw new Error('Enter a GitHub repository URL or owner/repository.');
  const match = value
    .trim()
    .match(
      /^(?:(?:https:\/\/github\.com\/)|(?:git@github\.com:))?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/
    );
  if (!match || [match[1], match[2]].some((v) => v === '.' || v === '..'))
    throw new Error('Use a github.com repository URL or owner/repository.');
  return `${match[1]}/${match[2]}`;
}
function safePath(value) {
  if (
    typeof value !== 'string' ||
    value.length > 1000 ||
    value
      .split('/')
      .some(
        (v) =>
          !v ||
          v === '.' ||
          v === '..' ||
          /[\x00-\x1f<>:"\\|?*]/.test(v) ||
          /[. ]$/.test(v) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v) ||
          /^\.git$/i.test(v)
      )
  )
    throw new Error('This repository contains a path Windows cannot open.');
  return value;
}
function linkValid(link) {
  repository(link?.repository);
  if (
    typeof link.branch !== 'string' ||
    !link.branch ||
    link.branch.length > 256 ||
    /[\x00-\x1f]/.test(link.branch)
  )
    throw new Error('Choose a valid branch.');
  safePath(link.assembly);
  if (!/\.sld(asm|prt)$/i.test(link.assembly)) throw new Error('Choose a SolidWorks assembly or part.');
  if (
    link.configuration !== undefined &&
    (typeof link.configuration !== 'string' || link.configuration.length > 256)
  )
    throw new Error('Invalid configuration.');
  return link;
}
async function bytes(response, max) {
  if (!response.ok) throw new Error(`GitHub file download failed (${response.status}).`);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > max) throw new Error('A CAD download exceeds the size limit.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
function commitDetails(row) {
  const info = row.commit;
  const date = info?.committer?.date || info?.author?.date;
  if (
    !/^[a-f0-9]{40}$/.test(row.sha) ||
    typeof info?.message !== 'string' ||
    !Number.isFinite(Date.parse(date))
  )
    return undefined;
  const account = info.author ? row.author : row.committer;
  const avatar = account?.avatar_url;
  return {
    sha: row.sha,
    message: info.message.slice(0, 65536),
    author: info.author?.name || account?.login || info.committer?.name || 'Unknown author',
    login: account?.login,
    date,
    avatar:
      typeof avatar === 'string' && /^https:\/\/avatars\.githubusercontent\.com\//.test(avatar)
        ? avatar
        : undefined,
  };
}
function pointer(data) {
  if (data.length > 1024 || !data.toString().startsWith('version https://git-lfs.github.com/spec/v1\n'))
    return null;
  const text = data.toString(),
    oid = text.match(/^oid sha256:([a-f0-9]{64})$/m)?.[1],
    size = Number(text.match(/^size (\d+)$/m)?.[1]);
  if (!oid || !Number.isSafeInteger(size) || size < 1 || size > 512 * 1024 * 1024)
    throw new Error('Invalid or oversized Git LFS file.');
  return { oid, size };
}
class GitHub {
  constructor(account, directory, { fetch = globalThis.fetch } = {}) {
    Object.assign(this, { account, directory, fetch });
    this.snapshots = new Map();
  }
  async request(route, options = {}) {
    const token = await this.account.token();
    const response = await this.fetch(`https://api.github.com${route}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'CutPilot',
        ...options.headers,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) {
      if ([404, 409, 422].includes(response.status))
        throw Object.assign(
          new Error(
            response.status === 404
              ? 'Repository, branch or file not found. Check your GitHub access.'
              : 'GitHub rejected the update (' + response.status + ').'
          ),
          { status: response.status }
        );
      if (response.status === 401) throw new Error('GitHub sign-in expired. Reconnect your account.');
      if (response.status === 403 || response.status === 429)
        throw new Error('GitHub access is limited. Check repository permissions or try again later.');
      throw new Error(`GitHub request failed (${response.status}).`);
    }
    return response;
  }
  async json(route) {
    return (await this.request(route)).json();
  }
  // SolidLocker's on-demand release check, also available without a CAD account.
  async checkForUpdate(current) {
    const repo = 'RU-Airborne/CutPilot',
      route = `/repos/${repo}/releases/latest`;
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'CutPilot' };
    const request = async () => {
      try {
        return await this.fetch('https://api.github.com' + route, {
          headers: { ...headers },
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
        });
      } catch {
        throw new Error('Could not reach GitHub. Check your connection and try again.');
      }
    };
    let response = await request();
    // Private releases are hidden from anonymous requests.
    if ([404, 403, 429].includes(response.status) && (await this.account.status()).signedIn) {
      headers.Authorization = 'Bearer ' + (await this.account.token());
      response = await request();
    }
    if (response.status === 404)
      throw new Error(
        'No published CutPilot release is visible to this account. Check the project on GitHub.'
      );
    if (response.status === 401) throw new Error('Sign in to GitHub again to check private releases.');
    if (response.status === 403 || response.status === 429)
      throw new Error('GitHub limited access to releases. Check your access or try again later.');
    if (!response.ok)
      throw new Error(`GitHub could not check for updates (${response.status}). Try again later.`);
    const tag = (await response.json())?.tag_name;
    if (typeof tag !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(tag))
      throw new Error('Could not read the latest version. Check the project on GitHub.');
    const latest = tag.replace(/^v/, '');
    const installed = current.split('.').map(Number),
      released = latest.split('.').map(Number);
    const index = released.findIndex((n, i) => n !== installed[i]);
    return {
      current,
      latest,
      newer: index >= 0 && released[index] > installed[index],
      url: `https://github.com/${repo}/releases/tag/${tag}`,
    };
  }
  async repositories() {
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const rows = await this.json(`/user/repos?per_page=100&sort=updated&page=${page}`);
      all.push(
        ...rows.map((r) => ({
          name: r.full_name,
          branch: r.default_branch,
          description: r.description || '',
          private: !!r.private,
          updatedAt: r.updated_at,
        }))
      );
      if (rows.length < 100) break;
    }
    return all;
  }
  async branchHeads(value) {
    const repo = repository(value),
      heads = [];
    for (let page = 1; ; page++) {
      const rows = await this.json(`/repos/${repo}/branches?per_page=100&page=${page}`);
      if (
        !Array.isArray(rows) ||
        rows.some((r) => typeof r?.name !== 'string' || !/^[a-f0-9]{40}$/.test(r.commit?.sha))
      )
        throw new Error('Invalid branches from GitHub.');
      for (const row of rows)
        if (row.name !== 'cutpilot-data') heads.push({ name: row.name, sha: row.commit.sha });
      if (rows.length < 100) return heads;
    }
  }
  async branches(value) {
    return (await this.branchHeads(value)).map((head) => head.name);
  }
  async history(value, ref, file, page = 1) {
    const repo = repository(value);
    if (
      typeof ref !== 'string' ||
      !ref.trim() ||
      ref.length > 256 ||
      /[\x00-\x1f]/.test(ref) ||
      !Number.isSafeInteger(page) ||
      page < 1
    )
      throw new Error('Invalid commit history request.');
    let headSha = ref;
    if (!/^[a-f0-9]{40}$/.test(headSha)) {
      if (page !== 1) throw new Error('Continue history from the first page’s commit.');
      const branch = await this.json(`/repos/${repo}/branches/${encodeURIComponent(ref)}`);
      headSha = branch?.commit?.sha;
      if (typeof headSha !== 'string' || !/^[a-f0-9]{40}$/.test(headSha))
        throw new Error('Invalid branch head from GitHub.');
    }
    const params = new URLSearchParams({ sha: headSha, per_page: '100', page: String(page) });
    if (file !== undefined) params.set('path', safePath(file));
    const response = await this.request(`/repos/${repo}/commits?${params}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid commit history from GitHub.');
    const commits = rows.map(commitDetails);
    if (commits.some((commit) => !commit)) throw new Error('Incomplete commit details from GitHub.');
    return { headSha, commits, hasMore: (response.headers.get('link') || '').includes('rel="next"') };
  }
  async snapshot(value, branch) {
    const repo = repository(value);
    if (typeof branch !== 'string' || !branch || branch.length > 256) throw new Error('Choose a branch.');
    const head = await this.json(`/repos/${repo}/commits/${encodeURIComponent(branch)}`),
      commit = head.sha;
    if (!/^[a-f0-9]{40}$/.test(commit) || !head.commit?.tree?.sha) throw new Error('Invalid GitHub commit.');
    const cacheKey = repo + '@' + commit;
    if (this.snapshots.has(cacheKey))
      return { ...this.snapshots.get(cacheKey), checkedAt: new Date().toISOString() };
    const files = {};
    let count = 0;
    const collect = (entries, prefix = '') => {
      for (const entry of entries) {
        if (entry.type === 'blob' && CAD.test(entry.path)) {
          const name = safePath(prefix + entry.path);
          if (entry.mode !== '100644' && entry.mode !== '100755')
            throw new Error('CAD links must be stored as regular files.');
          if (!/^[a-f0-9]{40}$/.test(entry.sha)) throw new Error('Invalid GitHub file version.');
          files[name] = entry.sha;
          if (++count > 5000)
            throw new Error('This repository has more than 5,000 CAD and supporting files.');
        }
      }
    };
    const tree = await this.json(`/repos/${repo}/git/trees/${head.commit.tree.sha}?recursive=1`);
    if (!tree.truncated) collect(tree.tree);
    else {
      const queue = [{ sha: head.commit.tree.sha, prefix: '' }];
      let requests = 0;
      while (queue.length) {
        if (++requests > 1000) throw new Error('This repository has too many folders.');
        const item = queue.shift(),
          node = await this.json(`/repos/${repo}/git/trees/${item.sha}`);
        if (node.truncated) throw new Error('GitHub could not list the complete repository.');
        collect(node.tree, item.prefix);
        for (const entry of node.tree)
          if (entry.type === 'tree') queue.push({ sha: entry.sha, prefix: item.prefix + entry.path + '/' });
      }
    }
    const folded = new Set();
    for (const name of Object.keys(files)) {
      const k = name.toLowerCase();
      if (folded.has(k))
        throw new Error(
          'Two CAD paths differ only by letter case. Rename one before opening this repository on Windows.'
        );
      folded.add(k);
    }
    const result = { commit, files, checkedAt: new Date().toISOString(), head: commitDetails(head) };
    this.snapshots.set(cacheKey, result);
    if (this.snapshots.size > 8) this.snapshots.delete(this.snapshots.keys().next().value);
    return result;
  }
  async assemblies(repo, branch) {
    const snapshot = await this.snapshot(repo, branch);
    return Object.keys(snapshot.files)
      .filter((p) => /\.sld(asm|prt)$/i.test(p))
      .sort((a, b) => Number(/\.sldprt$/i.test(a)) - Number(/\.sldprt$/i.test(b)) || a.localeCompare(b));
  }
  checkoutFile(repo) {
    return path.join(this.directory, 'checkouts', sha(repository(repo).toLowerCase()) + '.json');
  }
  async rememberCheckout(folder, repo) {
    const file = this.checkoutFile(repo);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(await fs.realpath(folder)));
  }
  async materialize(link, snapshot, onFile = () => {}) {
    linkValid(link);
    if (!snapshot.files[link.assembly])
      throw new Error('The selected model was removed from this branch. Choose another assembly or part.');
    const repo = repository(link.repository),
      key = sha(repo.toLowerCase());
    const directory = path.join(this.directory, 'github', key);
    const objectDir = path.join(this.directory, 'cad-objects', key);
    const checkout = await fs
      .readFile(this.checkoutFile(repo), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    await fs.mkdir(objectDir, { recursive: true });
    const objects = await fs.realpath(objectDir);
    // Preparation is serialized. Keep one replaceable tree per repo and reuse
    // verified blobs across branches, commits and assembly selections.
    const staging = path.join(directory, 'source.partial');
    await fs.rm(staging, { recursive: true, force: true });
    await fs.mkdir(staging, { recursive: true });
    const blob = (data) =>
      crypto
        .createHash('sha1')
        .update('blob ' + data.length + '\0')
        .update(data)
        .digest('hex');
    async function read(file, root) {
      try {
        const resolved = await fs.realpath(file);
        if (!resolved.startsWith(root + path.sep)) return;
        const stat = await fs.stat(resolved);
        if (stat.isFile() && stat.size <= 512 * 1024 * 1024) return await fs.readFile(resolved);
      } catch {
        /* A missing, locked or moved file falls back to GitHub. */
      }
    }
    async function store(file, data) {
      const temp = file + '.' + crypto.randomUUID();
      try {
        await fs.writeFile(temp, data, { flag: 'wx' });
        await fs.rename(temp, file);
      } finally {
        await fs.rm(temp, { force: true });
      }
    }
    const obtain = async (name, oid) => {
      const cached = path.join(objects, oid);
      let raw = await read(cached, objects);
      if (raw && blob(raw) !== oid) raw = undefined;
      const local =
        checkout && (!raw || pointer(raw))
          ? await read(path.join(checkout, ...name.split('/')), checkout)
          : undefined;
      if (!raw) {
        if (local && blob(local) === oid) raw = local;
        else {
          onFile({ message: 'Downloading ' + name, completed, total: entries.length });
          raw = await bytes(
            await this.request('/repos/' + repo + '/git/blobs/' + oid, {
              headers: { Accept: 'application/vnd.github.raw+json' },
            }),
            512 * 1024 * 1024
          );
          if (blob(raw) !== oid) throw new Error('GitHub returned a different version of ' + name + '.');
        }
        await store(cached, raw);
      }
      const lfs = pointer(raw);
      if (!lfs) return cached;
      const payload = path.join(objects, lfs.oid);
      const matches = (data) => data && data.length === lfs.size && sha(data) === lfs.oid;
      if (matches(await read(payload, objects))) return payload;
      let data = local;
      if (!matches(data)) {
        const token = await this.account.token();
        const batch = await this.fetch(`https://github.com/${link.repository}.git/info/lfs/objects/batch`, {
          method: 'POST',
          headers: {
            Authorization: 'Basic ' + Buffer.from('x-access-token:' + token).toString('base64'),
            Accept: 'application/vnd.git-lfs+json',
            'Content-Type': 'application/vnd.git-lfs+json',
            'User-Agent': 'CutPilot',
          },
          body: JSON.stringify({ operation: 'download', transfers: ['basic'], objects: [lfs] }),
          redirect: 'error',
          signal: AbortSignal.timeout(60000),
        });
        if (!batch.ok)
          throw new Error(
            `Git LFS download is unavailable for ${name}. Check access and repository bandwidth.`
          );
        const object = (await batch.json()).objects?.[0],
          action = object?.actions?.download;
        if (object?.oid !== lfs.oid || !action) throw new Error(`Git LFS content is missing for ${name}.`);
        const url = new URL(action.href);
        if (url.protocol !== 'https:' || url.username || url.password)
          throw new Error('Invalid Git LFS download address.');
        // Only LFS-provided headers go to the signed download host, never our GitHub token.
        data = await bytes(
          await this.fetch(url, {
            headers: action.header || {},
            redirect: 'error',
            signal: AbortSignal.timeout(180000),
          }),
          lfs.size
        );
        if (data.length !== lfs.size || sha(data) !== lfs.oid)
          throw new Error(`Git LFS verification failed for ${name}.`);
      }
      await store(payload, data);
      return payload;
    };
    const entries = Object.entries(snapshot.files),
      pending = new Map();
    let completed = 0,
      total = 0,
      cursor = 0,
      failure;
    const worker = async () => {
      while (!failure && cursor < entries.length) {
        const [name, oid] = entries[cursor++];
        try {
          safePath(name);
          if (!/^[a-f0-9]{40}$/.test(oid)) throw new Error('Invalid GitHub file version.');
          if (!pending.has(oid)) pending.set(oid, obtain(name, oid));
          const file = await pending.get(oid);
          total += (await fs.stat(file)).size;
          if (total > 2 * 1024 * 1024 * 1024) throw new Error('This CAD snapshot exceeds 2 GB.');
          const target = path.join(staging, ...name.split('/'));
          await fs.mkdir(path.dirname(target), { recursive: true });
          await fs.link(file, target).catch(() => fs.copyFile(file, target));
          onFile({ message: 'Preparing ' + name, completed: ++completed, total: entries.length });
        } catch (error) {
          failure ??= error;
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: 4 }, worker));
      if (failure) throw failure;
      await fs.rm(path.join(directory, 'source'), { recursive: true, force: true });
      await fs.rename(staging, path.join(directory, 'source'));
      return { directory: path.join(directory, 'source'), snapshot };
    } catch (error) {
      await fs.rm(staging, { recursive: true, force: true });
      throw error;
    }
  }
}
async function checkoutSource(directory) {
  const git = await resolveGit();
  const remote = await run(git, ['-C', directory, 'remote', 'get-url', 'origin']),
    branch = (await run(git, ['-C', directory, 'symbolic-ref', '--short', 'HEAD'])).trim();
  return { repository: repository(remote.trim()), branch };
}
module.exports = { bytes, GitHub, repository, safePath, linkValid, pointer, checkoutSource, sha };
