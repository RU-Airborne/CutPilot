import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const require = createRequire(import.meta.url),
  root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({
  root,
  server: { host: '127.0.0.1', port: 1420, strictPort: true, watch: { ignored: ['**/native-dist/**'] } },
});
let desktop, closing;
async function close(code = 0) {
  if (closing) return closing;
  closing = (async () => {
    desktop?.kill();
    await server.close();
    process.exitCode = code;
  })();
  return closing;
}
try {
  await server.listen();
  server.printUrls();
  console.log('Opening CutPilot. UI edits update this window automatically.');
  desktop = spawn(require('electron'), [root, ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CUTPILOT_DEV: '1' },
  });
  desktop.on('error', (error) => {
    console.error(error.message);
    void close(1);
  });
  desktop.on('exit', (code) => void close(code ?? 0));
  process.once('SIGINT', () => void close());
  process.once('SIGTERM', () => void close());
} catch (error) {
  await close(1);
  throw error;
}
