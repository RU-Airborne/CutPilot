const { createHash } = require('node:crypto');

// Pin the private release asset, never a path or URL from a CAD project.
// Only this digest and GitHub identifiers ship in the public installer.
const repo = 'https://api.github.com/repos/RU-Airborne/CutPilot-Config';
const asset = repo + '/releases/assets/897988137';
const digest = '4cc21365686f1ddd680021888c4ddd6983bde5532763f47629fb2dc136ef3214';

function desktopClient(json) {
  const client = json?.installed;
  if (
    typeof client?.client_id !== 'string' ||
    !/^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(client.client_id) ||
    (client.client_secret !== undefined && typeof client.client_secret !== 'string')
  )
    throw new Error('Select the Google OAuth JSON for a Desktop app, not a web app or service account.');
  return { client_id: client.client_id, client_secret: client.client_secret || '' };
}

async function isAirborneMember(account, cancel, request = fetch) {
  const token = await account.token();
  const response = await request('https://api.github.com/user/memberships/orgs/RU-Airborne', {
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'CutPilot',
    },
    redirect: 'error',
    signal: AbortSignal.any([cancel, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) return false;
  const membership = await response.json();
  return membership.state === 'active' && membership.organization?.login?.toLowerCase() === 'ru-airborne';
}

async function teamClient(account, cancel, request = fetch) {
  const token = await account.token();
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(15000)]);
  const headers = { Authorization: 'Bearer ' + token, 'User-Agent': 'CutPilot' };
  const denied =
    'Check that your GitHub account can read RU-Airborne/CutPilot-Config, or choose a desktop client JSON in Settings.';
  try {
    const meta = await request(repo, { headers, redirect: 'error', signal });
    if (!meta.ok) throw new Error();
    const info = await meta.json();
    if (info.id !== 1501256344 || info.private !== true) throw new Error();
    let response = await request(asset, {
      headers: { ...headers, Accept: 'application/octet-stream' },
      redirect: 'manual',
      signal,
    });
    if (response.status === 302) {
      const url = new URL(response.headers.get('location'));
      if (
        url.protocol !== 'https:' ||
        url.port ||
        url.username ||
        url.password ||
        !['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname)
      )
        throw new Error();
      // A signed asset URL needs no GitHub authorization header.
      response = await request(url.href, { redirect: 'error', signal });
    }
    if (!response.ok) throw new Error();
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 16384) throw new Error();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error();
    return desktopClient(JSON.parse(bytes.toString('utf8')));
  } catch {
    // Keep response bodies and temporary signed URLs out of renderer errors.
    if (cancel.aborted) throw new Error('Google sign-in cancelled.');
    if (signal.aborted) throw new Error('Google setup timed out. Check your connection and try again.');
    throw new Error('Could not verify Google setup. ' + denied);
  }
}

module.exports = { desktopClient, isAirborneMember, teamClient };
