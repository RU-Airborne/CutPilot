const path = require('node:path');
const fs = require('node:fs/promises');
const { checkoutSource, linkValid } = require('./github.cjs');

// Only a local command-line handoff, never a URL protocol or repository script.
function argument(args) {
  return args.find((arg) => arg.startsWith('--solidlocker='))?.slice('--solidlocker='.length);
}
async function openSelection(encoded, github) {
  if (!encoded || encoded.length > 32768) throw new Error('Invalid SolidLocker selection.');
  const { folder, repository, branch, assembly } = JSON.parse(
    Buffer.from(encoded, 'base64url').toString('utf8')
  );
  const source = linkValid({ repository, branch, assembly });
  if (!path.isAbsolute(folder) || branch === 'cutpilot-data')
    throw new Error('Choose an assembly or part in SolidLocker.');
  const root = await fs.realpath(folder);
  const file = await fs.realpath(path.join(root, assembly));
  if (!file.startsWith(root + path.sep) || !(await fs.stat(file)).isFile())
    throw new Error('Model outside the selected checkout.');
  const actual = await checkoutSource(root);
  if (actual.repository.toLowerCase() !== repository.toLowerCase() || actual.branch !== branch)
    throw new Error('The SolidLocker repository or branch changed. Open the model again.');
  await github.rememberCheckout(root, repository);
  return source;
}
async function registerLauncher(app) {
  const dir = path.join(app.getPath('appData'), 'CutPilot');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'solidlocker.json'),
    JSON.stringify({
      executable: process.execPath,
      root: app.isPackaged ? undefined : app.getAppPath(),
    }),
    { mode: 0o600 }
  );
}
module.exports = { argument, openSelection, registerLauncher };
