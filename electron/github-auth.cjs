// Adapted from SolidLocker's github_auth.rs and proc.rs (GPL-3.0).
// Credentials stay in the main process. Signing out never removes shared Git credentials.
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

function run(
  exe,
  args,
  { input = '', cwd = os.tmpdir(), interactive = false, timeout = 15000, signal } = {}
) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: interactive ? 'always' : 'never' },
    });
    let out = '',
      done = false;
    const abort = () => {
      child.kill();
      finish(new Error('GitHub sign-in cancelled.'));
    };
    const finish = (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      error ? reject(error) : resolve(out);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error('Git sign-in timed out.'));
    }, timeout);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.length > 1024 * 1024) {
        child.kill();
        finish(new Error('Git returned too much data.'));
      }
    });
    // Credential helpers can echo credentials to stderr. Never return or log it.
    child.stderr.resume();
    child.on('error', () =>
      finish(new Error('Git is unavailable. Install Git for Windows or use an access token.'))
    );
    child.on('close', (code) =>
      finish(
        code
          ? new Error('GitHub sign-in is unavailable. Sign in through SolidLocker or use an access token.')
          : null
      )
    );
    child.stdin.on('error', () => {});
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    child.stdin.end(input);
  });
}
async function resolveGit() {
  const candidates = ['git'];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    if (local) {
      const desktop = path.join(local, 'GitHubDesktop');
      for (const entry of (await fs.readdir(desktop).catch(() => []))
        .filter((n) => n.startsWith('app-'))
        .sort()
        .reverse())
        candidates.push(path.join(desktop, entry, 'resources/app/git/cmd/git.exe'));
    }
    for (const key of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'])
      if (process.env[key]) candidates.push(path.join(process.env[key], 'Git/cmd/git.exe'));
  }
  for (const exe of candidates)
    try {
      await run(exe, ['--version']);
      return exe;
    } catch {}
  throw new Error('Install Git for Windows to reuse SolidLocker sign-in, or connect with an access token.');
}
class GitHubAccount {
  constructor(directory, safeStorage, { fetch = globalThis.fetch, git = resolveGit, execute = run } = {}) {
    Object.assign(this, { directory, safeStorage, fetch, git, execute });
    this.file = path.join(directory, 'github-account.enc');
  }
  async load() {
    if (this.value) return this.value;
    try {
      this.value = JSON.parse(this.safeStorage.decryptString(await fs.readFile(this.file)));
      return this.value;
    } catch {
      return null;
    }
  }
  async avatar(url, signal) {
    try {
      const target = new URL(url);
      if (
        target.protocol !== 'https:' ||
        target.hostname !== 'avatars.githubusercontent.com' ||
        target.port ||
        target.username ||
        target.password
      )
        return '';
      target.searchParams.set('s', '112');
      // Avatar requests are public. Never forward the account token to this host.
      const response = await this.fetch(target.href, {
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (
        !response.ok ||
        !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type) ||
        !response.body
      )
        return '';
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 2 * 1024 * 1024) throw new Error('Avatar is too large.');
        chunks.push(chunk);
      }
      return size ? `data:${type};base64,${Buffer.concat(chunks).toString('base64')}` : '';
    } catch {
      return '';
    }
  }
  async profile(user, signal, previous) {
    return {
      login: user.login,
      name: typeof user.name === 'string' ? user.name.trim() : '',
      avatar:
        (await this.avatar(user.avatar_url, signal)) ||
        (previous?.login === user.login ? previous.avatar : '') ||
        '',
    };
  }
  async status(refresh = false) {
    let value = await this.load();
    // Main-process account operations share a queue. Refresh once per minute at
    // most, including old saved sign-ins that have no name or avatar yet.
    if (refresh && value?.token && Date.now() - (this.profileAttemptAt || 0) > 60000) {
      this.profileAttemptAt = Date.now();
      try {
        const signal = AbortSignal.timeout(8000);
        const response = await this.fetch('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${value.token}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'CutPilot',
          },
          redirect: 'error',
          signal,
        });
        if (!response.ok) throw new Error('Profile unavailable.');
        const user = await response.json();
        if (typeof user.login !== 'string' || !user.login) throw new Error('Invalid profile.');
        const next = { ...value, ...(await this.profile(user, signal, value)) };
        await fs.writeFile(this.file + '.tmp', this.safeStorage.encryptString(JSON.stringify(next)), {
          mode: 0o600,
        });
        await fs.rename(this.file + '.tmp', this.file);
        this.value = value = next;
      } catch {
        /* Keep the last profile when GitHub is unavailable. */
      }
    }
    return {
      signedIn: !!value?.token,
      login: value?.login || '',
      name: value?.name || '',
      avatar: value?.avatar || '',
      canPrepare: process.platform === 'win32',
    };
  }
  async token() {
    const value = await this.load();
    if (!value?.token) throw new Error('Connect your GitHub account first.');
    return value.token;
  }
  cancelSignIn() {
    this.pending?.abort();
  }
  async signIn(token, interactive = true) {
    if (this.pending) throw new Error('A GitHub sign-in is already in progress.');
    const controller = new AbortController(),
      signal = controller.signal;
    this.pending = controller;
    try {
      let credential, exe;
      if (token === undefined) {
        exe = await this.git();
        credential = await this.execute(exe, ['credential', 'fill'], {
          input: 'protocol=https\nhost=github.com\n\n',
          interactive,
          timeout: interactive ? 300000 : 15000,
          signal,
        });
        token = credential
          .split(/\r?\n/)
          .find((line) => line.startsWith('password='))
          ?.slice(9);
      }
      signal.throwIfAborted();
      if (typeof token !== 'string' || !token.trim() || token.length > 4096 || /[\r\n]/.test(token))
        throw new Error('Enter a valid GitHub access token.');
      token = token.trim();
      const response = await this.fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'CutPilot',
        },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      });
      if (!response.ok)
        throw new Error('GitHub could not verify this sign-in. Check the token and its organization access.');
      const user = await response.json();
      if (typeof user.login !== 'string') throw new Error('GitHub returned an invalid account.');
      if (!this.safeStorage.isEncryptionAvailable())
        throw new Error('Secure account storage is unavailable.');
      if (credential) {
        await this.execute(exe, ['credential', 'approve'], { input: credential, signal });
        const saved = await this.execute(exe, ['credential', 'fill'], {
          input: 'protocol=https\nhost=github.com\n\n',
          signal,
        });
        if (
          saved
            .split(/\r?\n/)
            .find((line) => line.startsWith('password='))
            ?.slice(9) !== token
        )
          throw new Error('Git could not keep the GitHub sign-in. Connect with an access token instead.');
      }
      const value = { ...(await this.profile(user, signal)), token };
      await fs.mkdir(this.directory, { recursive: true });
      signal.throwIfAborted();
      await fs.writeFile(this.file + '.tmp', this.safeStorage.encryptString(JSON.stringify(value)), {
        mode: 0o600,
      });
      if (signal.aborted) {
        await fs.rm(this.file + '.tmp', { force: true });
        signal.throwIfAborted();
      }
      await fs.rename(this.file + '.tmp', this.file);
      this.value = value;
      this.profileAttemptAt = Date.now();
      return this.status();
    } finally {
      if (this.pending === controller) this.pending = null;
    }
  }
  async signOut() {
    this.value = null;
    await fs.rm(this.file, { force: true });
    return this.status();
  }
}
module.exports = { GitHubAccount, resolveGit, run };
