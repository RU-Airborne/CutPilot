const { contextBridge, ipcRenderer } = require('electron');
const invoke = (channel, ...args) =>
  ipcRenderer.invoke(channel, ...args).catch((error) => {
    throw new Error(error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''));
  });
contextBridge.exposeInMainWorld(
  'cutpilot',
  Object.freeze({
    developmentWorkspace: () => invoke('development-workspace'),
    recentProjects: () => invoke('recent-projects'),
    rememberProject: (project) => invoke('remember-project', project),
    openRecentProject: (id) => invoke('open-recent-project', id),
    forgetProject: (id) => invoke('forget-project', id),
    showProjectFolder: () => invoke('show-project-folder'),
    subassemblyCuts: (source) => invoke('subassembly-cuts', source),
    productionSetSheet: (source, previous, id) => invoke('production-set-sheet', source, previous, id),
    productionRead: (source) => invoke('production-read', source),
    shareStep: (source, head) => invoke('share-step', source, head),
    productionWrite: (source, head, assembly, sheet, step) =>
      invoke('production-write', source, head, assembly, sheet, step),
    nextLaunch: () => invoke('next-launch'),
    onLaunch: (callback) => {
      const handler = () => callback();
      ipcRenderer.on('launch-request', handler);
      return () => ipcRenderer.removeListener('launch-request', handler);
    },
    googleReport: (input, project, preview) => invoke('google-report', input, project, preview),
    githubStatus: () => invoke('github-status'),
    checkForUpdate: () => invoke('check-for-update'),
    githubSignIn: (token) => invoke('github-sign-in', token),
    githubUseExistingSignIn: () => invoke('github-use-existing-sign-in'),
    githubCancelSignIn: () => invoke('github-cancel-sign-in'),
    githubSignOut: () => invoke('github-sign-out'),
    githubRepositories: () => invoke('github-repositories'),
    githubBranches: (repo) => invoke('github-branches', repo),
    githubBranchHeads: (repo) => invoke('github-branch-heads', repo),
    githubAssemblies: (repo, branch) => invoke('github-assemblies', repo, branch),
    githubCheckout: () => invoke('github-checkout'),
    githubCheck: (source) => invoke('github-check', source),
    githubHistory: (repo, ref, file, page) => invoke('github-history', repo, ref, file, page),
    onPreparationProgress: (callback) => {
      const listener = (_event, value) => callback(value);
      ipcRenderer.on('preparation-progress', listener);
      return () => ipcRenderer.removeListener('preparation-progress', listener);
    },
    githubPrepare: (source, commit, team) => invoke('github-prepare', source, commit, team),
    setTheme: (theme) => invoke('set-theme', theme),
    setProjectName: (name) => invoke('set-project-name', name),
    onMenuAction: (callback) => {
      const handler = (_event, command) => callback(command);
      ipcRenderer.on('menu-action', handler);
      return () => ipcRenderer.removeListener('menu-action', handler);
    },
    importStep: () => invoke('import-step'),
    openProject: (forwarded) => invoke('open-project', forwarded),
    prepareProject: (project) => invoke('prepare-project', project),
    startupProject: () => invoke('startup-project'),
    saveProject: (project, saveAs = false) => invoke('save-project', project, saveAs),
    importBom: () => invoke('import-bom'),
    importTracker: () => invoke('import-tracker'),
    exportTracker: (project) => invoke('export-tracker', project),
    openLink: (url) => invoke('open-link', url),
    exportParts: (project, partIds) => invoke('export-parts', project, partIds),
    googleStatus: () => invoke('google-status'),
    googlePrepareTeam: () => invoke('google-prepare-team'),
    googleConfigure: () => invoke('google-configure'),
    googleSignIn: () => invoke('google-sign-in'),
    googleCancelSignIn: () => invoke('google-cancel-sign-in'),
    googleSignOut: () => invoke('google-sign-out'),
    googleFind: (id, source) => invoke('google-find', id, source),
    googleConnect: (url, project) => invoke('google-connect', url, project),
    googleCreate: (project) => invoke('google-create', project),
    googleSync: (link, events, parts) => invoke('google-sync', link, events, parts),
    googleUpload: (link, project) => invoke('google-upload', link, project),
  })
);
