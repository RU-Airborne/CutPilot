const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell, safeStorage } = require('electron');
const { GoogleAccount } = require('./google-auth.cjs');
const { isAirborneMember, teamClient } = require('./google-client.cjs');
const { GoogleSheets } = require('./google-sheets.cjs');
const { GitHubAccount } = require('./github-auth.cjs');
const { GitHub, checkoutSource, linkValid, repository } = require('./github.cjs');
const solidworks = require('./solidworks.cjs');
const { Workspaces } = require('./workspaces.cjs');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
app.setName('CutPilot');
const windows = process.platform === 'win32';
const windowsAppId = 'com.scavenx.cutpilot'; // Match the installer and its shortcuts.
if (windows) app.setAppUserModelId(windowsAppId);
let win, projectPath, googleAccount;
const locker = require('./solidlocker.cjs');
const handoffs = [];
function enqueue(value) {
  if (value) handoffs.push(value);
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (value) win.webContents.send('launch-request');
  }
}
const handoff = locker.argument(process.argv);
const filename = process.argv
  .slice(app.isPackaged ? 1 : 2)
  .find((arg) => /\.cutpilot$/i.test(arg) && !arg.startsWith('-'));
const startupPath = filename ? path.resolve(filename) : '';
const primary = app.requestSingleInstanceLock({ handoff: handoff || '', startupPath });
if (!primary) app.quit();
else {
  enqueue(handoff);
  app.on('second-instance', (_event, _argv, _dir, data) =>
    enqueue(data?.handoff || (data?.startupPath ? { filename: data.startupPath } : null))
  );
}
let googleQueue = Promise.resolve();
let githubQueue = Promise.resolve();
function serialGitHub(fn) {
  const result = githubQueue.then(fn, fn);
  githubQueue = result.catch(() => {});
  return result;
}
function serialGoogle(fn) {
  const result = googleQueue.then(fn, fn);
  googleQueue = result.catch(() => {});
  return result;
}
const root = path.join(__dirname, '..');
const importLabel = process.platform === 'win32' ? 'Import STEP or SLDPRT' : 'Import STEP';
function solidWorksOptions(report) {
  const exe = app.isPackaged
    ? path.join(process.resourcesPath, 'solidworks', 'cutpilot-solidworks.exe')
    : path.join(root, 'native-dist', 'cutpilot-solidworks.exe');
  return { directory: app.getPath('userData'), exe, cad, children, report };
}
const children = new Set();
function cad(request, report) {
  return new Promise((resolve, reject) => {
    const exe = app.isPackaged
      ? path.join(process.resourcesPath, 'cad', 'cutpilot-cad' + (process.platform === 'win32' ? '.exe' : ''))
      : process.env.CUTPILOT_PYTHON ||
        path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const args = app.isPackaged ? [] : [path.join(root, 'backend', 'worker.py')];
    const child = spawn(exe, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      cwd: app.isPackaged ? process.resourcesPath : root,
    });
    children.add(child);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    let out = '',
      err = '',
      finished = false;
    const timeout = ['import', 'import-native'].includes(request.action) ? 600000 : 300000;
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`CAD operation timed out after ${timeout / 60000} minutes. Try a smaller assembly.`));
    }, timeout);
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      children.delete(child);
      error ? reject(error) : resolve(result);
    };
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.length > 150 * 1024 * 1024) {
        child.kill();
        finish(new Error('Assembly data exceeds 150 MB. Try opening a smaller subassembly.'));
      }
    });
    if (report)
      solidworks.readProgress(child.stderr, (event) => {
        if (!finished) {
          timer.refresh();
          report(event);
        }
      });
    child.stderr.on('data', (chunk) => {
      err = (err + chunk).slice(-4000);
    });
    child.on('error', (e) =>
      finish(
        new Error(
          `CAD engine could not start: ${e.message}. In development, install backend requirements in .venv.`
        )
      )
    );
    child.on('close', (code) => {
      if (finished) return;
      try {
        const data = JSON.parse(out);
        if (!data.ok) throw new Error(data.error);
        finish(null, data.result);
      } catch (e) {
        finish(new Error(code ? `CAD engine exited (${code}): ${err || e.message}` : e.message));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}
async function pick(title, extensions) {
  const r = await dialog.showOpenDialog(win, {
    title,
    properties: ['openFile'],
    filters: [{ name: title, extensions }],
  });
  return r.canceled ? null : r.filePaths[0];
}
async function readProject(filename) {
  const stat = await fs.stat(filename);
  if (stat.size > 150 * 1024 * 1024) throw new Error('Project exceeds 150 MB.');
  const result = JSON.parse(await fs.readFile(filename, 'utf8'));
  projectPath = filename;
  return result;
}
function register(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
      throw new Error('Untrusted request.');
    return fn(...args);
  });
}
if (primary)
  app.whenReady().then(() => {
    const githubAccount = new GitHubAccount(app.getPath('userData'), safeStorage);
    googleAccount = new GoogleAccount(
      app.getPath('userData'),
      safeStorage,
      (url) => shell.openExternal(url),
      {
        isTeamMember: (signal) => isAirborneMember(githubAccount, signal),
        resolveClient: (signal) => teamClient(githubAccount, signal),
      }
    );
    const sheets = new GoogleSheets((route, options) => googleAccount.request(route, options));
    const github = new GitHub(githubAccount, app.getPath('userData'));
    const production = new (require('./production.cjs').Production)(github);
    register('production-set-sheet', (source, previous, id) => production.setSheet(source, previous, id));
    register('production-read', (source) => production.read(source));
    register('share-step', (source, head) => production.shareStep(source, head));
    register('production-write', (source, head, assembly, sheet, step) =>
      production.write(source, head, assembly, sheet, step)
    );
    register('next-launch', async () => {
      // Keep paths in the main process until the renderer saves the old workspace.
      if (handoffs[0]?.filename) return 'project';
      return handoffs.length ? locker.openSelection(handoffs.shift(), github) : null;
    });
    void locker.registerLauncher(app).catch(() => {});
    const workspaces = new Workspaces(app.getPath('userData'));
    register('subassembly-cuts', (source) => {
      linkValid(source);
      return workspaces.children(source);
    });
    register('recent-projects', () => workspaces.list());
    register('remember-project', async (project) => {
      const record = await workspaces.remember(project, projectPath);
      projectPath = record.filePath;
      return record;
    });
    register('open-recent-project', async (id) => {
      const saved = await workspaces.open(id);
      projectPath = saved.filePath;
      return saved.project;
    });
    register('forget-project', (id) => workspaces.forget(id));
    register('show-project-folder', () => {
      if (projectPath) shell.showItemInFolder(projectPath);
    });
    // The Windows build embeds the multi-size icon in CutPilot.exe. Electron needs it explicitly in development.
    const icon = path.join(root, 'assets', windows ? 'icon.ico' : 'icon.png');
    win = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 1080,
      minHeight: 700,
      title: 'CutPilot',
      icon: windows && app.isPackaged ? undefined : icon,
      backgroundColor: '#14171d',
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    if (windows && !app.isPackaged) win.setAppDetails({ appId: windowsAppId, appIconPath: icon });
    const send = (command) => () => win.webContents.send('menu-action', command);
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === 'darwin'
          ? [
              {
                label: 'CutPilot',
                submenu: [
                  { role: 'about' },
                  { type: 'separator' },
                  { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: send('settings') },
                  { type: 'separator' },
                  { role: 'quit' },
                ],
              },
            ]
          : []),
        {
          label: '&File',
          submenu: [
            { label: 'Open from GitHub…', click: send('github') },
            { label: importLabel + '…', accelerator: 'CmdOrCtrl+I', click: send('import') },
            { label: 'Open project…', accelerator: 'CmdOrCtrl+O', click: send('open') },
            { label: 'Save project', accelerator: 'CmdOrCtrl+S', click: send('save') },
            { label: 'Save project as…', accelerator: 'CmdOrCtrl+Shift+S', click: send('save-as') },
            { type: 'separator' },
            { label: 'Import BOM…', accelerator: 'CmdOrCtrl+Shift+B', click: send('bom') },
            { label: 'Cut tracker', click: send('tracker') },
            { label: 'Export tracker as XLSX…', click: send('export-tracker') },
            { label: 'PDF export', accelerator: 'CmdOrCtrl+E', click: send('export') },
            { type: 'separator' },
            {
              label: 'Settings…',
              accelerator: process.platform === 'darwin' ? undefined : 'Ctrl+,',
              click: send('settings'),
            },
            { type: 'separator' },
            { role: 'quit', label: 'Exit' },
          ],
        },
        {
          label: '&Edit',
          submenu: [
            { role: 'undo' },
            { role: 'redo' },
            { type: 'separator' },
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'selectAll' },
          ],
        },
        {
          label: '&View',
          submenu: [
            { role: 'resetZoom' },
            { role: 'zoomIn' },
            { role: 'zoomOut' },
            { type: 'separator' },
            { role: 'togglefullscreen' },
          ],
        },
        {
          label: '&Help',
          submenu: [
            {
              label: 'About CutPilot',
              click: () =>
                dialog.showMessageBox(win, {
                  type: 'info',
                  title: 'CutPilot',
                  message: 'CutPilot ' + app.getVersion(),
                  detail: 'STEP import · Laser-cut PDFs · Assembly tracking\nGPL-3.0',
                }),
            },
          ],
        },
      ])
    );
    win.setMenuBarVisibility(process.platform !== 'darwin');
    const development = !app.isPackaged && process.env.CUTPILOT_DEV === '1';
    const start = development
      ? 'http://127.0.0.1:1420'
      : pathToFileURL(path.join(root, 'dist/index.html')).href;
    let legacyWorkspace;
    register('development-workspace', () =>
      development
        ? (legacyWorkspace ??= require('./dev-workspace.cjs').developmentWorkspace(BrowserWindow))
        : null
    );
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== start) event.preventDefault();
    });
    win.webContents.session.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
    register('set-theme', async (theme) => {
      if (['system', 'light', 'dark'].includes(theme)) nativeTheme.themeSource = theme;
    });
    register('github-status', () => serialGitHub(() => githubAccount.status(true)));
    register('check-for-update', () => github.checkForUpdate(app.getVersion()));
    const changeGitHubAccount = (change) =>
      serialGitHub(async () => {
        const status = await change();
        googleAccount.clearTeamSetup();
        return status;
      });
    register('github-sign-in', (token) => changeGitHubAccount(() => githubAccount.signIn(token)));
    register('github-use-existing-sign-in', () =>
      changeGitHubAccount(() => githubAccount.signIn(undefined, false))
    );
    register('github-cancel-sign-in', () => githubAccount.cancelSignIn());
    register('github-sign-out', () => changeGitHubAccount(() => githubAccount.signOut()));
    register('github-repositories', () => github.repositories());
    register('github-branches', (repo) => github.branches(repo));
    register('github-branch-heads', (repo) => github.branchHeads(repo));
    register('github-assemblies', (repo, branch) => github.assemblies(repo, branch));
    register('github-check', (source) => {
      linkValid(source);
      return github.snapshot(source.repository, source.branch);
    });
    register('github-history', (repo, ref, file, page) => github.history(repo, ref, file, page));
    register('github-checkout', async () => {
      const result = await dialog.showOpenDialog(win, {
        title: 'Choose SolidLocker project folder',
        properties: ['openDirectory'],
      });
      if (result.canceled) return null;
      const selected = await checkoutSource(result.filePaths[0]);
      await github.rememberCheckout(result.filePaths[0], selected.repository);
      return selected;
    });
    register('github-prepare', (source, commit, team) =>
      serialGitHub(async () => {
        source = { ...linkValid(source), repository: repository(source.repository) };
        if (commit !== undefined && !/^[a-f0-9]{40}$/.test(commit))
          throw new Error('Invalid GitHub revision.');
        const sender = win.webContents,
          started = Date.now();
        const send = (value) => {
          if (!sender.isDestroyed()) sender.send('preparation-progress', value);
        };
        try {
          const result = await solidworks.prepare(github, source, commit, {
            team: team === true,
            production,
            ...solidWorksOptions((event) => send({ ...event, started })),
          });
          if (!commit) projectPath = null;
          return result;
        } finally {
          send(null);
        }
      })
    );
    register('set-project-name', async (name) => {
      if (typeof name === 'string') win.setTitle(name.slice(0, 150) + ' — CutPilot');
    });
    register('import-step', async () => {
      const filename = await pick(
        importLabel,
        process.platform === 'win32' ? ['step', 'stp', 'sldprt'] : ['step', 'stp']
      );
      if (!filename) return null;
      const sender = win.webContents,
        started = Date.now();
      const send = (value) => {
        if (!sender.isDestroyed()) sender.send('preparation-progress', value);
      };
      const report = (event) => send({ ...event, started });
      try {
        const part = /\.sldprt$/i.test(filename);
        if (part && process.platform !== 'win32')
          throw new Error('Open this part on Windows with SolidWorks, or import a STEP export.');
        report({ message: 'Reading ' + path.basename(filename) });
        const result = part
          ? await serialGitHub(() => solidworks.importPart(filename, solidWorksOptions(report)))
          : await cad({ action: 'import', path: filename }, report);
        projectPath = null;
        return result;
      } finally {
        send(null);
      }
    });
    register('open-project', async (forwarded) => {
      const filename = forwarded
        ? handoffs[0]?.filename && handoffs.shift().filename
        : await pick('Open CutPilot project', ['cutpilot']);
      return filename ? readProject(filename) : null;
    });
    register('prepare-project', (project) => cad({ action: 'prepare-project', project }));
    register('startup-project', async () => (startupPath ? readProject(startupPath) : null));
    register('save-project', async (project, saveAs) => {
      let target = saveAs ? null : projectPath;
      if (!target) {
        const r = await dialog.showSaveDialog(win, {
          title: 'Save CutPilot project',
          defaultPath: (project.name || 'project').replace(/[<>:"/\\|?*]/g, '_') + '.cutpilot',
          filters: [{ name: 'CutPilot project', extensions: ['cutpilot'] }],
        });
        if (r.canceled || !r.filePath) return null;
        target = r.filePath;
      }
      const temporary = target + '.' + process.pid + '.tmp';
      await fs.writeFile(temporary, JSON.stringify(project));
      await fs.rename(temporary, target);
      projectPath = target;
      return target;
    });
    register('import-bom', async () => {
      const filename = await pick('Import parts list', ['xlsx', 'csv', 'tsv', 'txt']);
      return filename ? cad({ action: 'bom', path: filename }) : null;
    });
    register('import-tracker', async () => {
      const filename = await pick('Import tracker', ['xlsx', 'csv', 'tsv', 'txt']);
      return filename ? cad({ action: 'tracker-import', path: filename }) : null;
    });
    register('export-tracker', async (project) => {
      const r = await dialog.showSaveDialog(win, {
        title: 'Export tracker',
        defaultPath: (project.name || 'project').replace(/[<>:"/\\|?*]/g, '_') + '-tracker.xlsx',
        filters: [{ name: 'Excel workbook', extensions: ['xlsx'] }],
      });
      if (r.canceled || !r.filePath) return null;
      const temporary = r.filePath + '.' + process.pid + '.tmp';
      try {
        await cad({ action: 'tracker-export', project, path: temporary, format: 'xlsx' });
        await fs.rename(temporary, r.filePath);
        return r.filePath;
      } finally {
        await fs.rm(temporary, { force: true });
      }
    });
    register('open-link', async (value) => {
      if (typeof value !== 'string' || value.length > 8192) throw new Error('Invalid link.');
      const url = new URL(value);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Only web links can be opened.');
      await shell.openExternal(url.href);
    });
    register('export-parts', async (project, partIds) => {
      if (Array.isArray(partIds) && partIds.length === 1) {
        const part = project.parts.find((p) => p.id === partIds[0]);
        if (!part) throw new Error('Unknown part.');
        const r = await dialog.showSaveDialog(win, {
          title: 'Export part PDF',
          defaultPath: part.name.replace(/[<>:"/\\|?*]/g, '_') + '.pdf',
          filters: [{ name: 'Vector PDF', extensions: ['pdf'] }],
        });
        if (r.canceled || !r.filePath) return null;
        const temporary = r.filePath + '.' + process.pid + '.tmp';
        try {
          const result = await cad({ action: 'export-one', project, partId: part.id, path: temporary });
          await fs.rename(temporary, r.filePath);
          return { ...result, file: r.filePath };
        } finally {
          await fs.rm(temporary, { force: true });
        }
      }
      const r = await dialog.showOpenDialog(win, {
        title: 'Choose PDF export folder',
        properties: ['openDirectory', 'createDirectory'],
      });
      return r.canceled ? null : cad({ action: 'export', project, directory: r.filePaths[0], partIds });
    });
    register('google-status', () => googleAccount.status());
    register('google-prepare-team', () => googleAccount.prepareTeamSetup());
    register('google-configure', () =>
      serialGoogle(async () => {
        const file = await pick('Google Desktop OAuth client', ['json']);
        if (!file) return googleAccount.status();
        if ((await fs.stat(file)).size > 1024 * 1024) throw new Error('Google client file is too large.');
        return googleAccount.configure(JSON.parse(await fs.readFile(file, 'utf8')));
      })
    );
    register('google-sign-in', () => serialGoogle(() => googleAccount.signIn()));
    register('google-cancel-sign-in', () => googleAccount.cancel?.());
    register('google-sign-out', () => serialGoogle(() => googleAccount.signOut()));
    register('google-find', (id, source) => serialGoogle(() => sheets.find(id, source)));
    register('google-connect', (url, project) => serialGoogle(() => sheets.connect(url, project)));
    register('google-create', (project) => serialGoogle(() => sheets.create(project)));
    register('google-sync', (link, events, parts) =>
      serialGoogle(async () => {
        const github = events.length
          ? await serialGitHub(() => githubAccount.status()).catch(() => undefined)
          : undefined;
        const by =
          github?.signedIn && github.login ? '@' + github.login : (await googleAccount.status()).email;
        return sheets.sync(link, events, by, parts);
      })
    );
    register('google-report', (input, project, preview) =>
      serialGoogle(() => sheets.report(input, project, preview))
    );
    register('google-upload', (link, project) =>
      serialGoogle(() => {
        if (
          project.parts.some((p) => p.sourceStale) ||
          (project.gitSource && project.gitSource.preparedCommit !== project.gitSource.commit)
        )
          throw new Error('Refresh CAD before uploading the new part revisions.');
        return sheets.upload(link, project);
      })
    );
    win.loadURL(start);
  });
app.on('before-quit', () => {
  googleAccount?.cancel?.();
  for (const child of children) child.kill();
});
app.on('window-all-closed', () => app.quit());
