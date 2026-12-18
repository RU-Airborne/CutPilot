const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { OAuth2Client, CodeChallengeMethod } = require('google-auth-library');
const { desktopClient } = require('./google-client.cjs');
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

class GoogleAccount {
  constructor(directory, safeStorage, openExternal, options = {}) {
    this.resolveClient = options.resolveClient;
    this.isTeamMember = options.isTeamMember;
    this.file = path.join(directory, 'google-account.enc');
    this.safeStorage = safeStorage;
    this.openExternal = openExternal;
    this.OAuthClient = options.OAuthClient || OAuth2Client;
    this.fetch = options.fetch || fetch;
    this.timeoutMs = options.timeoutMs || 180000;
    this.data = null;
    this.cancel = null;
    this.oauth = null;
  }
  async load() {
    if (this.data) return this.data;
    try {
      const encrypted = await fs.readFile(this.file);
      if (!this.safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is unavailable.');
      this.data = JSON.parse(this.safeStorage.decryptString(encrypted));
    } catch (e) {
      if (e.code === 'ENOENT') this.data = {};
      else throw new Error('Google account storage could not be unlocked on this computer.');
    }
    return this.data;
  }
  async persist(data = this.data) {
    if (!this.safeStorage.isEncryptionAvailable())
      throw new Error('Secure account storage is unavailable on this computer.');
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.tmp';
    await fs.writeFile(temp, this.safeStorage.encryptString(JSON.stringify(data)), { mode: 0o600 });
    await fs.rename(temp, this.file);
  }
  async status() {
    const d = await this.load();
    return { configured: !!d.client, signedIn: !!d.tokens?.refresh_token, email: d.email || '' };
  }
  // Keep a verified setup in memory for this GitHub session. Only an explicit
  // Google sign-in can open a browser or save OAuth credentials.
  clearTeamSetup() {
    this.teamLookup?.abort();
    this.teamLookup = undefined;
    this.teamClient = undefined;
  }
  async prepareTeamSetup() {
    if (this.teamClient) return true;
    this.teamLookup?.abort();
    const lookup = new AbortController();
    this.teamLookup = lookup;
    try {
      const data = await this.load();
      if (data.client && !data.team) return false;
      if (!(await this.isTeamMember(lookup.signal))) return false;
      lookup.signal.throwIfAborted();
      const client = data.client ?? (await this.resolveClient(lookup.signal));
      lookup.signal.throwIfAborted();
      this.teamClient = client;
      return true;
    } catch {
      // Missing organization permissions or a network failure should never block GitHub.
      return false;
    } finally {
      if (this.teamLookup === lookup) this.teamLookup = undefined;
    }
  }
  async configure(json) {
    const client = desktopClient(json);
    this.cancel?.();
    this.oauth = null;
    const next = { client };
    await this.persist(next);
    this.clearTeamSetup();
    this.data = next;
    return this.status();
  }
  async signIn() {
    const d = await this.load();
    if (this.cancel) throw new Error('Google sign-in is already open.');
    if (!this.safeStorage.isEncryptionAvailable()) throw new Error('Secure account storage is unavailable.');
    let credentials = d.client ?? this.teamClient;
    if (!credentials) {
      if (!this.resolveClient) throw new Error('Configure Google sign-in in Settings first.');
      const controller = new AbortController();
      this.cancel = () => controller.abort();
      try {
        credentials = await this.resolveClient(controller.signal);
        if (controller.signal.aborted) throw new Error('Google sign-in cancelled.');
      } finally {
        this.cancel = null;
      }
    }
    const state = crypto.randomBytes(32).toString('base64url');
    let resolveCode,
      rejectCode,
      timer,
      cancelled = false;
    const codePromise = new Promise((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });
    // Attach immediately so a cancellation during browser launch cannot reject unhandled.
    codePromise.catch(() => {});
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const expected = Buffer.from(state),
        received = Buffer.from(url.searchParams.get('state') || '');
      if (
        req.method !== 'GET' ||
        url.pathname !== '/oauth2callback' ||
        received.length !== expected.length ||
        !crypto.timingSafeEqual(expected, received)
      ) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Invalid sign-in response.');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
      });
      res.end(
        '<!doctype html><title>CutPilot</title><h1>Return to CutPilot</h1><p>You can close this window.</p>'
      );
      if (url.searchParams.has('error'))
        rejectCode(new Error('Google sign-in was cancelled or access was not granted.'));
      else if (!url.searchParams.get('code')) rejectCode(new Error('Google did not return a sign-in code.'));
      else resolveCode(url.searchParams.get('code'));
    });
    const cleanup = () => {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections?.();
      this.cancel = null;
    };
    this.cancel = () => {
      cancelled = true;
      rejectCode(new Error('Google sign-in cancelled.'));
      cleanup();
    };
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const redirect = `http://127.0.0.1:${server.address().port}/oauth2callback`;
      const client = new this.OAuthClient(credentials.client_id, credentials.client_secret, redirect);
      const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
      const url = client.generateAuthUrl({
        access_type: 'offline',
        scope: ['openid', 'email', SHEETS_SCOPE],
        state,
        prompt: 'consent',
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      });
      timer = setTimeout(() => rejectCode(new Error('Google sign-in timed out. Try again.')), this.timeoutMs);
      await this.openExternal(url);
      const code = await codePromise;
      const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirect });
      if (!tokens.refresh_token || !tokens.access_token)
        throw new Error('Google did not grant offline access. Sign in again.');
      const info = await client.getTokenInfo(tokens.access_token);
      if (!info.scopes.includes(SHEETS_SCOPE)) throw new Error('Google Sheets access was not granted.');
      client.setCredentials(tokens);
      const response = await this.fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error('Could not read the signed-in Google account.');
      const user = await response.json();
      if (cancelled) throw new Error('Google sign-in cancelled.');
      const next = {
        client: credentials,
        team: d.team || !d.client,
        tokens,
        email: user.email || '',
      };
      await this.persist(next);
      this.data = next;
      this.oauth = client;
      return this.status();
    } finally {
      cleanup();
    }
  }
  async signOut() {
    this.cancel?.();
    const d = await this.load();
    this.data = d.team ? {} : { client: d.client };
    this.oauth = null;
    await this.persist();
    return this.status();
  }
  async accessToken() {
    const d = await this.load();
    if (!d.tokens?.refresh_token) throw new Error('Sign in to Google to sync this tracker.');
    if (!this.oauth) {
      this.oauth = new this.OAuthClient(d.client.client_id, d.client.client_secret);
      this.oauth.setCredentials(d.tokens);
    }
    try {
      const { token } = await this.oauth.getAccessToken();
      if (!token) throw new Error('No access token.');
      this.data.tokens = { ...this.data.tokens, ...this.oauth.credentials };
      await this.persist();
      return token;
    } catch {
      throw new Error('Google access could not be refreshed. Check your connection or sign in again.');
    }
  }
  async request(route, { method = 'GET', body } = {}) {
    if (!route.startsWith('/spreadsheets') || route.includes('://'))
      throw new Error('Invalid Sheets request.');
    const token = await this.accessToken();
    const response = await this.fetch('https://sheets.googleapis.com/v4' + route, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || `Google Sheets returned ${response.status}.`);
    return data;
  }
}
module.exports = { GoogleAccount, SHEETS_SCOPE };
