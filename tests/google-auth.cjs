const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { GoogleAccount, SHEETS_SCOPE } = require('../electron/google-auth.cjs');
const secure = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s).reverse(),
  decryptString: (b) => Buffer.from(b).reverse().toString(),
};
const client = { installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'client-value' } };
class FakeOAuth {
  constructor(id, secret, redirect) {
    this.redirect = redirect;
    this.credentials = {};
  }
  async generateCodeVerifierAsync() {
    return { codeVerifier: 'verifier-value', codeChallenge: 'challenge-value' };
  }
  generateAuthUrl(options) {
    assert.equal(options.code_challenge_method, 'S256');
    assert.equal(options.code_challenge, 'challenge-value');
    assert(options.scope.includes(SHEETS_SCOPE));
    return (
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({ state: options.state, redirect_uri: this.redirect })
    );
  }
  async getToken(options) {
    assert.equal(options.codeVerifier, 'verifier-value');
    assert.equal(options.code, 'valid-code');
    return { tokens: { refresh_token: 'refresh-value', access_token: 'access-value' } };
  }
  async getTokenInfo() {
    return { scopes: [SHEETS_SCOPE] };
  }
  setCredentials(tokens) {
    this.credentials = tokens;
  }
  async getAccessToken() {
    return { token: 'refreshed-access-value' };
  }
}
async function withAccount(fn, open) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cutpilot-auth-'));
  try {
    await fn(
      new GoogleAccount(dir, secure, open || (() => {}), {
        OAuthClient: FakeOAuth,
        fetch: async () => ({ ok: true, json: async () => ({ email: 'tester@example.com' }) }),
        timeoutMs: 1000,
      }),
      dir
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
test('only desktop OAuth clients are accepted and tokens stay encrypted', async () => {
  await withAccount(async (account, dir) => {
    await assert.rejects(account.configure({ web: client.installed }), /Desktop/);
    const status = await account.configure(client);
    assert.equal(status.configured, true);
    assert.equal(status.signedIn, false);
    assert(!(await fs.readFile(path.join(dir, 'google-account.enc'), 'utf8')).includes('client-value'));
  });
});
test('sign-in uses loopback, PKCE and state before storing account tokens', async () => {
  const open = async (authUrl) => {
    const auth = new URL(authUrl),
      redirect = new URL(auth.searchParams.get('redirect_uri'));
    assert.equal(redirect.hostname, '127.0.0.1');
    redirect.searchParams.set('code', 'valid-code');
    redirect.searchParams.set('state', 'wrong');
    assert.equal((await fetch(redirect)).status, 400);
    redirect.searchParams.set('state', auth.searchParams.get('state'));
    assert.equal((await fetch(redirect)).status, 200);
  };
  await withAccount(async (account, dir) => {
    await account.configure(client);
    const result = await account.signIn();
    assert.equal(result.signedIn, true);
    assert.equal(result.email, 'tester@example.com');
    assert(!(await fs.readFile(path.join(dir, 'google-account.enc'), 'utf8')).includes('refresh-value'));
    await account.signOut();
    assert.equal((await account.status()).signedIn, false);
  }, open);
});
test('sign-in can be cancelled and never saves a partial session', async () => {
  await withAccount(async (account) => {
    await account.configure(client);
    account.openExternal = async () => account.cancel();
    await assert.rejects(account.signIn(), /cancelled/);
    assert.equal((await account.status()).signedIn, false);
  });
});
test('missing secure storage prevents credential persistence', async () => {
  await withAccount(async (account) => {
    account.safeStorage = { isEncryptionAvailable: () => false };
    await assert.rejects(account.configure(client), /Secure account storage/);
  });
});
