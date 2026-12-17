const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { GitHub, repository, safePath, pointer, sha } = require('../electron/github.cjs');
const { GitHubAccount } = require('../electron/github-auth.cjs');
const json = (value) =>
  new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s).reverse(),
  decryptString: (b) => Buffer.from(b).reverse().toString(),
};
const gitBlob = (data) => sha(Buffer.concat([Buffer.from(`blob ${data.length}\0`), data]), 'sha1');
const commit = 'a'.repeat(40),
  tree = 'b'.repeat(40),
  account = { token: async () => 'test-token' };
test('CutPilot checks stable releases numerically without requiring a CAD account', async () => {
  for (const [tag_name, newer] of [
    ['v0.10.0', true],
    ['0.9.9', false],
    ['v0.9.8', false],
    ['v1.0.0', true],
  ]) {
    const github = new GitHub({}, '', {
      fetch: async (url, options) => {
        assert.equal(url, 'https://api.github.com/repos/RU-Airborne/CutPilot/releases/latest');
        assert.equal(options.headers.Authorization, undefined);
        return json({ tag_name, html_url: 'https://example.org/' });
      },
    });
    assert.deepEqual(await github.checkForUpdate('0.9.9'), {
      current: '0.9.9',
      latest: tag_name.replace(/^v/, ''),
      newer,
      url: 'https://github.com/RU-Airborne/CutPilot/releases/tag/' + tag_name,
    });
  }
});
test('a private release is checked with the existing sign-in only when needed', async () => {
  const github = new GitHub({ ...account, status: async () => ({ signedIn: true }) }, '', {
    fetch: async (url, { headers }) =>
      headers.Authorization === 'Bearer test-token'
        ? json({ tag_name: 'v0.4.0' })
        : new Response(null, { status: 404 }),
  });
  assert.equal((await github.checkForUpdate('0.3.7')).newer, true);
});
test('missing, inaccessible or invalid releases never report the app is current', async () => {
  const github = new GitHub({ status: async () => ({ signedIn: false }) }, '', {
    fetch: async () => new Response(null, { status: 404 }),
  });
  await assert.rejects(github.checkForUpdate('0.3.7'), /No published/);
  github.fetch = async () => json({ tag_name: 'nightly' });
  await assert.rejects(github.checkForUpdate('0.3.7'), /latest version/);
  github.fetch = async () => {
    throw Error('offline');
  };
  await assert.rejects(github.checkForUpdate('0.3.7'), /reach GitHub/);
});
async function temporary(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cutpilot-github-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
test('loads all branch commits at a stable head across pages and only filters paths on request', async () => {
  const requests = [],
    head = 'd'.repeat(40);
  const github = new GitHub(account, '', {
    fetch: async (url) => {
      const parsed = new URL(url);
      requests.push(parsed);
      if (parsed.pathname.includes('/branches/')) return json({ commit: { sha: head } });
      const first = parsed.searchParams.get('page') === '1';
      const row = {
        sha: first ? head : commit,
        commit: {
          message: first ? 'Update team notes' : 'Add wing rib',
          author: { name: 'Pilot', date: '2026-12-01T12:00:00Z' },
        },
      };
      return new Response(JSON.stringify([row]), {
        headers: first ? { link: '<https://api.github.com/next>; rel="next"' } : {},
      });
    },
  });
  const latest = await github.history('team/plane', 'feature/wing', undefined, 1);
  assert.equal(requests[0].pathname, '/repos/team/plane/branches/feature%2Fwing');
  assert.equal(latest.headSha, head);
  assert(latest.hasMore);
  assert.equal(latest.commits[0].message, 'Update team notes');
  assert.equal(requests[1].searchParams.get('sha'), head);
  assert.equal(requests[1].searchParams.has('path'), false);
  const older = await github.history('team/plane', latest.headSha, undefined, 2);
  assert.equal(older.hasMore, false);
  assert.equal(older.commits[0].sha, commit);
  assert.equal(requests[2].searchParams.get('page'), '2');
  await github.history('team/plane', head, 'Wing/Rib.SLDPRT', 1);
  assert.equal(requests[3].searchParams.get('path'), 'Wing/Rib.SLDPRT');
});
test('includes branch heads from every page when listing repository history', async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({
    name: 'branch-' + i,
    commit: { sha: i.toString(16).padStart(40, '0') },
  }));
  const github = new GitHub(account, '', {
    fetch: async (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      return json(rows.slice((page - 1) * 100, page * 100));
    },
  });
  const heads = await github.branchHeads('team/plane');
  assert.equal(heads.length, 101);
  assert.deepEqual(heads[100], { name: 'branch-100', sha: rows[100].commit.sha });
  assert.deepEqual(
    await github.branches('team/plane'),
    rows.map((row) => row.name)
  );
});
test('accepts GitHub checkout URLs while rejecting credentials and unsafe Windows paths', () => {
  for (const value of [
    'team/aircraft',
    'https://github.com/team/aircraft.git',
    'git@github.com:team/aircraft.git',
  ])
    assert.equal(repository(value), 'team/aircraft');
  for (const value of [
    'https://github.com.evil/team/aircraft',
    'https://secret@github.com/team/aircraft',
    '../aircraft',
    'https://github.com/team/repo/tree/main',
  ])
    assert.throws(() => repository(value));
  for (const value of [
    '../part.sldprt',
    '/part.sldprt',
    'a\\part.sldprt',
    'a/CON.sldprt',
    'a /part.sldprt',
    'a/.git/file.txt',
    'a:b.sldprt',
  ])
    assert.throws(() => safePath(value));
  assert.equal(safePath('Wing/Rib 1.SLDPRT'), 'Wing/Rib 1.SLDPRT');
});
test('reuses SolidLocker Git credentials, validates them and stores only encrypted credentials', () =>
  temporary(async (dir) => {
    const calls = [];
    const credential = 'protocol=https\nhost=github.com\nusername=pilot\npassword=secret-value\n\n';
    const auth = new GitHubAccount(dir, secure, {
      git: async () => 'git',
      execute: async (_exe, args, options) => {
        calls.push({ args, options });
        return args[1] === 'fill' ? credential : '';
      },
      fetch: async (url, options) => {
        assert.equal(url, 'https://api.github.com/user');
        assert.equal(options.headers.Authorization, 'Bearer secret-value');
        return json({ login: 'pilot' });
      },
    });
    const status = await auth.signIn();
    assert.equal(status.login, 'pilot');
    assert(!JSON.stringify(status).includes('secret-value'));
    assert.deepEqual(
      calls.map((c) => c.args[1]),
      ['fill', 'approve', 'fill']
    );
    assert.equal(calls[0].options.interactive, true);
    assert(!(await fs.readFile(auth.file, 'utf8')).includes('secret-value'));
    assert.equal(await new GitHubAccount(dir, secure).token(), 'secret-value');
    await auth.signOut();
    assert.equal((await auth.status()).signedIn, false);
    assert.equal(calls.length, 3);
  }));
test('failed token validation never replaces a saved account', () =>
  temporary(async (dir) => {
    const auth = new GitHubAccount(dir, secure, { fetch: async () => new Response('', { status: 401 }) });
    await assert.rejects(auth.signIn('wrong-token'), /verify/);
    assert.equal((await auth.status()).signedIn, false);
    assert.equal((await fs.readdir(dir)).length, 0);
  }));
test('pins branch to one commit, handles truncated trees and caches complete snapshots', () =>
  temporary(async (dir) => {
    const calls = [];
    const github = new GitHub(account, dir, {
      fetch: async (url) => {
        calls.push(url);
        if (url.includes('/commits/')) return json({ sha: commit, commit: { tree: { sha: tree } } });
        if (url.endsWith('?recursive=1')) return json({ truncated: true, tree: [] });
        if (url.endsWith(tree)) return json({ tree: [{ type: 'tree', path: 'Wing', sha: 'c'.repeat(40) }] });
        return json({
          tree: [
            { type: 'blob', mode: '100644', path: 'rib.sldprt', sha: 'd'.repeat(40) },
            { type: 'blob', mode: '100644', path: 'README.md', sha: 'e'.repeat(40) },
          ],
        });
      },
    });
    const first = await github.snapshot('team/plane', 'Prototype/1');
    assert.equal(first.files['Wing/rib.sldprt'], 'd'.repeat(40));
    assert.equal(Object.keys(first.files).length, 1);
    assert(calls[0].endsWith('Prototype%2F1'));
    await github.snapshot('team/plane', 'Prototype/1');
    assert.equal(calls.length, 5);
  }));
test('checks Git and LFS content hashes and never sends GitHub authorization to the download host', () =>
  temporary(async (dir) => {
    const part = Buffer.from('native-part-data'),
      lfs = Buffer.from(
        `version https://git-lfs.github.com/spec/v1\noid sha256:${sha(part)}\nsize ${part.length}\n`
      ),
      oid = gitBlob(lfs);
    let downloads = 0;
    const github = new GitHub(account, dir, {
      fetch: async (url, options) => {
        if (String(url).includes('/git/blobs/')) return new Response(lfs);
        if (String(url).includes('/objects/batch')) {
          assert(options.headers.Authorization.startsWith('Basic '));
          return json({
            objects: [
              {
                oid: sha(part),
                actions: {
                  download: {
                    href: 'https://objects.example.test/part',
                    header: { 'X-Download': 'signed-value' },
                  },
                },
              },
            ],
          });
        }
        downloads++;
        assert.equal(options.headers.Authorization, undefined);
        assert.equal(options.headers['X-Download'], 'signed-value');
        return new Response(part);
      },
    });
    const source = { repository: 'team/plane', branch: 'main', assembly: 'Wing/rib.sldprt' },
      snapshot = { commit, files: { 'Wing/rib.sldprt': oid }, checkedAt: new Date().toISOString() };
    const cache = await github.materialize(source, snapshot);
    assert.deepEqual(await fs.readFile(path.join(cache.directory, 'Wing/rib.sldprt')), part);
    await github.materialize(source, snapshot);
    assert.equal(downloads, 1);
  }));
test('failed download cannot leave a completed snapshot or native file', () =>
  temporary(async (dir) => {
    const github = new GitHub(account, dir, { fetch: async () => new Response('wrong bytes') });
    await assert.rejects(
      github.materialize(
        { repository: 'team/plane', branch: 'main', assembly: 'a.sldasm' },
        { commit, files: { 'a.sldasm': 'd'.repeat(40) } }
      ),
      /different version/
    );
    const dirName = (await fs.readdir(path.join(dir, 'github')))[0];
    assert.deepEqual(await fs.readdir(path.join(dir, 'github', dirName)), []);
  }));
test('rejects GitHub API failures and malformed LFS objects without leaking server data', async () => {
  const github = new GitHub(account, 'unused', {
    fetch: async () => new Response('secret server detail', { status: 403 }),
  });
  await assert.rejects(
    github.snapshot('team/plane', 'main'),
    (e) => /permissions/.test(e.message) && !e.message.includes('secret')
  );
  assert.throws(
    () => pointer(Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:bad\nsize 1\n')),
    /Invalid/
  );
});
test('existing GitHub sign-in never opens an interactive credential prompt', () =>
  temporary(async (dir) => {
    const flags = [];
    const auth = new GitHubAccount(dir, secure, {
      git: async () => 'git',
      execute: async (_exe, _args, options) => {
        flags.push(options.interactive);
        return 'protocol=https\nhost=github.com\npassword=existing\n\n';
      },
      fetch: async () => json({ login: 'pilot' }),
    });
    await auth.signIn(undefined, false);
    assert.equal(flags[0], false);
    assert.equal((await auth.status()).signedIn, true);
  }));
test('cancelling browser sign-in does not persist an account returned later', () =>
  temporary(async (dir) => {
    let resolve;
    const auth = new GitHubAccount(dir, secure, {
      git: async () => 'git',
      execute: () =>
        new Promise((r) => {
          resolve = r;
        }),
      fetch: async () => json({ login: 'pilot' }),
    });
    const pending = auth.signIn();
    await new Promise((r) => setImmediate(r));
    auth.cancelSignIn();
    resolve('protocol=https\nhost=github.com\npassword=cancelled\n\n');
    await assert.rejects(pending);
    assert.equal((await auth.status()).signedIn, false);
    assert.deepEqual(await fs.readdir(dir), []);
  }));
test('fetches the account name and avatar without sending credentials to the image host, and keeps them offline', () =>
  temporary(async (dir) => {
    const image = Buffer.from('test-avatar');
    let images = 0;
    const auth = new GitHubAccount(dir, secure, {
      fetch: async (url, options) => {
        if (url === 'https://api.github.com/user') {
          assert.equal(options.headers.Authorization, 'Bearer profile-token');
          return json({
            login: 'pilot',
            name: 'Alex Pilot',
            avatar_url: 'https://avatars.githubusercontent.com/u/42?v=4',
          });
        }
        assert.equal(new URL(url).hostname, 'avatars.githubusercontent.com');
        assert.equal(options.headers?.Authorization, undefined);
        assert.equal(options.redirect, 'error');
        images++;
        return new Response(image, { headers: { 'Content-Type': 'image/png' } });
      },
    });
    const result = await auth.signIn('profile-token');
    assert.equal(result.name, 'Alex Pilot');
    assert.equal(result.avatar, 'data:image/png;base64,' + image.toString('base64'));
    assert.equal(images, 1);
    assert(!JSON.stringify(result).includes('profile-token'));
    const offline = new GitHubAccount(dir, secure, {
      fetch: async () => {
        throw new Error('Offline');
      },
    });
    const cached = await offline.status(true);
    assert.equal(cached.name, result.name);
    assert.equal(cached.avatar, result.avatar);
    assert.equal(cached.signedIn, true);
    await offline.signOut();
    assert.equal((await offline.status()).avatar, '');
    assert.equal((await offline.status()).name, '');
  }));
test('refreshes legacy saved accounts without signing in again and avoids duplicate profile requests', () =>
  temporary(async (dir) => {
    await fs.writeFile(
      path.join(dir, 'github-account.enc'),
      secure.encryptString(JSON.stringify({ login: 'pilot', token: 'saved-token' }))
    );
    let calls = 0;
    const auth = new GitHubAccount(dir, secure, {
      fetch: async () => {
        calls++;
        return json({ login: 'pilot', name: 'Updated Name', avatar_url: null });
      },
    });
    assert.equal((await auth.status(true)).name, 'Updated Name');
    assert.equal((await auth.status(true)).name, 'Updated Name');
    assert.equal(calls, 1);
    assert.equal((await new GitHubAccount(dir, secure).status()).name, 'Updated Name');
    assert.equal(await auth.token(), 'saved-token');
  }));
test('a missing display name or unusable avatar does not block GitHub sign-in', () =>
  temporary(async (dir) => {
    for (const url of [
      'https://elsewhere.example/avatar',
      'https://avatars.githubusercontent.com.evil/avatar',
      'data:image/svg+xml,bad',
    ]) {
      let calls = 0;
      const auth = new GitHubAccount(dir, secure, {
        fetch: async () => {
          calls++;
          return json({ login: 'pilot', name: null, avatar_url: url });
        },
      });
      const result = await auth.signIn('test-token');
      assert.equal(result.signedIn, true);
      assert.equal(result.name, '');
      assert.equal(result.avatar, '');
      assert.equal(calls, 1);
    }
    const auth = new GitHubAccount(dir, secure, {
      fetch: async (url) =>
        url === 'https://api.github.com/user'
          ? json({ login: 'pilot', avatar_url: 'https://avatars.githubusercontent.com/u/42' })
          : new Response(Buffer.alloc(2 * 1024 * 1024 + 1), { headers: { 'Content-Type': 'image/png' } }),
    });
    assert.equal((await auth.signIn('test-token')).avatar, '');
  }));
test('reuses verified checkout files and caches across commits and restarts, ignoring local edits', () =>
  temporary(async (dir) => {
    const checkout = path.join(dir, 'checkout');
    await fs.mkdir(checkout);
    const source = { repository: 'team/plane', branch: 'main', assembly: 'Tail.sldasm' };
    const files = {},
      data = new Map(),
      calls = [];
    for (const name of [
      'Tail.sldasm',
      'rib.sldprt',
      'tip.sldprt',
      'spar.sldprt',
      'tab.sldprt',
      'brace.sldprt',
      'tip2.sldprt',
    ]) {
      const raw = Buffer.from(name);
      files[name] = gitBlob(raw);
      data.set(files[name], raw);
    }
    await fs.writeFile(path.join(checkout, 'Tail.sldasm'), 'Tail.sldasm');
    await fs.writeFile(path.join(checkout, 'rib.sldprt'), 'unpublished edit');
    let active = 0,
      peak = 0;
    const client = () =>
      new GitHub(account, dir, {
        fetch: async (url) => {
          const id = url.split('/').pop();
          calls.push(id);
          peak = Math.max(++active, peak);
          await new Promise((resolve) => setTimeout(resolve, 12));
          active--;
          return new Response(data.get(id));
        },
      });
    await client().rememberCheckout(checkout, source.repository);
    const first = await client().materialize(source, { commit, files });
    assert.equal(calls.length, 6);
    assert(!calls.includes(files['Tail.sldasm']));
    assert(peak > 1 && peak <= 4);
    assert.equal(await fs.readFile(path.join(first.directory, 'rib.sldprt'), 'utf8'), 'rib.sldprt');
    const next = Buffer.from('new spar');
    files['spar.sldprt'] = gitBlob(next);
    data.set(gitBlob(next), next);
    await client().materialize(source, { commit: tree, files });
    assert.equal(calls.length, 7);
    assert.equal(calls.at(-1), gitBlob(next));
    assert.equal(await fs.readFile(path.join(checkout, 'rib.sldprt'), 'utf8'), 'unpublished edit');
  }));
