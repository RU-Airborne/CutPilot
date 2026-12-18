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

const { teamClient, desktopClient, isAirborneMember } = require('../electron/google-client.cjs');
test('team lookup checks private repository identity and never forwards GitHub credentials to assets', async () => {
  const account = { token: async () => 'test-token' };
  const { signal } = new AbortController();
  for (const info of [{ id: 1501256344, private: false }, { id: 123, private: true }]) {
    let requests = 0;
    await assert.rejects(teamClient(account, signal, async () => {
      requests++;
      return Response.json(info);
    }), /Could not verify/);
    assert.equal(requests, 1);
  }
  for (const host of ['release-assets.githubusercontent.com', 'example.com']) {
    const calls = [];
    const download = async (url, options) => {
      calls.push([new URL(url).hostname, options.headers?.Authorization, options.redirect]);
      if (calls.length === 1) return Response.json({ id: 1501256344, private: true });
      if (calls.length === 2) return Response.redirect('https://' + host + '/private-path', 302);
      return Response.json(client); // valid format, wrong checksum
    };
    await assert.rejects(teamClient(account, signal, download), /Could not verify/);
    assert.deepEqual(calls.slice(0, 2), [
      ['api.github.com', 'Bearer test-token', 'error'],
      ['api.github.com', 'Bearer test-token', 'manual'],
    ]);
    assert.deepEqual(calls.slice(2), host === 'example.com' ? [] : [[host, undefined, 'error']]);
  }
  assert.deepEqual(desktopClient({ installed: { ...client.installed, tokens: {}, token_uri: 'unsafe' } }), client.installed);
});

test('team setup happens on demand, survives restart and clears on Google sign-out', async () => {
  let lookups = 0;
  await withAccount(async (account, dir) => {
    account.resolveClient = async () => {
      lookups++;
      return client.installed;
    };
    assert.equal((await account.status()).configured, false);
    assert.equal(lookups, 0);
    assert.deepEqual(await account.signIn(), { configured: true, signedIn: true, email: 'tester@example.com' });
    assert.equal(lookups, 1);
    const file = await fs.readFile(path.join(dir, 'google-account.enc'), 'utf8');
    assert(!file.includes('client-value') && !file.includes('refresh-value'));
    const reopened = new GoogleAccount(dir, secure, () => {}, { OAuthClient: FakeOAuth });
    assert.equal(await reopened.accessToken(), 'refreshed-access-value');
    assert.deepEqual(await reopened.signOut(), { configured: false, signedIn: false, email: '' });
    assert.deepEqual(await fs.readdir(dir), ['google-account.enc']);
    assert.deepEqual(await reopened.load(), {});
  }, async (authUrl) => {
    const auth = new URL(authUrl);
    const redirect = new URL(auth.searchParams.get('redirect_uri'));
    redirect.searchParams.set('code', 'valid-code');
    redirect.searchParams.set('state', auth.searchParams.get('state'));
    await fetch(redirect);
  });
});

test('cancelled team setup leaves no credentials and imported clients bypass the lookup', async () => {
  await withAccount(async (account, dir) => {
    let lookups = 0;
    account.resolveClient = async (signal) => {
      lookups++;
      account.cancel();
      assert(signal.aborted);
      return client.installed;
    };
    await assert.rejects(account.signIn(), /cancelled/);
    assert.deepEqual(await fs.readdir(dir), []);
    await account.configure(client);
    account.openExternal = async () => account.cancel();
    await assert.rejects(account.signIn(), /cancelled/);
    assert.equal(lookups, 1);
    assert.equal((await account.signOut()).configured, true);
  });
});

test('only an active RU Airborne membership qualifies for automatic setup', async () => {
  const account = { token: async () => 'test-token' };
  const { signal } = new AbortController();
  for (const [state, login, expected] of [
    ['active', 'RU-Airborne', true],
    ['pending', 'RU-Airborne', false],
    ['active', 'Another-Org', false],
  ]) {
    const member = await isAirborneMember(account, signal, async (url, options) => {
      assert.equal(url, 'https://api.github.com/user/memberships/orgs/RU-Airborne');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer test-token');
      return Response.json({ state, organization: { login } });
    });
    assert.equal(member, expected);
  }
  for (const status of [403, 404]) {
    const result = await isAirborneMember(account, signal, async () => new Response(null, { status }));
    assert.equal(result, false);
  }
});

test('preloading team settings never starts Google sign-in and reuses the verified client', async () => {
  await withAccount(async (account, dir) => {
    let loads = 0, opens = 0;
    account.isTeamMember = async () => true;
    account.resolveClient = async () => {
      loads++;
      return client.installed;
    };
    account.openExternal = async () => {
      opens++;
      account.cancel();
    };
    assert.equal(await account.prepareTeamSetup(), true);
    assert.equal(await account.prepareTeamSetup(), true);
    assert.equal((await account.status()).signedIn, false);
    assert.deepEqual(await fs.readdir(dir), []);
    assert.equal(opens, 0);
    await assert.rejects(account.signIn(), /cancelled/);
    assert.equal(opens, 1);
    assert.equal(loads, 1);
    account.clearTeamSetup();
    account.isTeamMember = async () => false;
    assert.equal(await account.prepareTeamSetup(), false);
    assert.equal(loads, 1);
  });
});

test('failed, stale or manually configured team setup cannot show a successful preload', async () => {
  await withAccount(async (account) => {
    account.isTeamMember = async () => true;
    account.resolveClient = async () => { throw new Error('private configuration unavailable'); };
    assert.equal(await account.prepareTeamSetup(), false);
    account.resolveClient = async (signal) => {
      account.clearTeamSetup();
      assert.equal(signal.aborted, true);
      return client.installed;
    };
    assert.equal(await account.prepareTeamSetup(), false);
    account.resolveClient = async () => client.installed;
    assert.equal(await account.prepareTeamSetup(), true);
    await account.configure(client);
    assert.equal(await account.prepareTeamSetup(), false);
    assert.equal((await account.status()).configured, true);
  });
});
