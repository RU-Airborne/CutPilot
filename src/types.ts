export type Point = [number, number];
export type Grain = 'parallel' | 'perpendicular' | 'free';
export type TaperMode = 'larger' | 'smaller' | 'side';
export interface Profile {
  loops: Point[][];
  width: number;
  height: number;
  tolerance: number;
  method?: 'side-view' | 'larger-face' | 'smaller-face';
  projection?: 'silhouette';
  cutLines?: Point[][];
}
export interface Mesh {
  vertices: number[];
  indices: number[];
}
export interface SheetBasis {
  xAxis: [number, number, number];
  yAxis: [number, number, number];
  profileKey?: string;
}
export interface PartInstance {
  id: string;
  assemblyPath: string;
  mesh: Mesh;
  sheetBasis?: SheetBasis;
}
export interface Part {
  id: string;
  name: string;
  sourceName: string;
  assemblyPath: string;
  material: string;
  thickness: number | null;
  quantity: number;
  cut: number;
  revision: string;
  grain: Grain;
  subassemblyCut?: number;
  spare?: number;
  spareOverride?: boolean;
  allocationId?: string;
  splitOrigin?: string;
  subsystem?: string;
  cadFile?: string;
  cadUrl?: string;
  cutDate?: string;
  grainAngle: number;
  included: boolean;
  reviewed: boolean;
  notes: string;
  pdfUrl?: string;
  git?: PartSource;
  previousCut?: {
    commit?: string;
    geometry?: string;
    profile: Profile;
    cut: number;
    revision: string;
    thickness: number | null;
    material: string;
    cutDate?: string;
  };
  customLabel?: boolean;
  sourceStale?: boolean;
  cadUpdated?: boolean;
  instances?: PartInstance[];
  sheetBasis?: SheetBasis;
  sourceNames?: string[];
  geometryKey?: string;
  profileOptions?: Record<TaperMode, Profile>;
  /** Stock selection in mm; omitted/null uses the measured CAD thickness. */
  stockThickness?: number | null;
  profile: Profile | null;
  issue: string | null;
  mesh: Mesh;
}
export interface SheetLink {
  branchKey?: string;
  assemblyKey?: string;
  assemblyTitle?: string;
  copiesChecked?: boolean;
  spreadsheetId: string;
  tabTitle?: string;
  title: string;
  url: string;
  partSheetId: number;
  logSheetId: number;
  keys: string[];
}
export interface CutEvent {
  id: string;
  partId: string;
  revision: string;
  delta: number;
  at: string;
  by?: string;
}
export interface RecordedCut extends CutEvent {
  name: string;
  material?: string;
}
export type SheetPart = Pick<
  Part,
  'id' | 'name' | 'revision' | 'material' | 'quantity' | 'cut' | 'reviewed'
> &
  Partial<
    Pick<
      Part,
      | 'spare'
      | 'grain'
      | 'grainAngle'
      | 'stockThickness'
      | 'cutDate'
      | 'cadFile'
      | 'cadUrl'
      | 'pdfUrl'
      | 'notes'
      | 'subsystem'
    >
  >;
export interface SheetPartUpdate {
  id: string;
  part: SheetPart;
  publishReview: boolean;
  allowCreate: boolean;
  reviewId?: string;
  commentId?: string;
  nameId?: string;
  quantityId?: string;
}
export interface GoogleStatus {
  configured: boolean;
  signedIn: boolean;
  email: string;
}
export interface SheetSnapshot {
  link: SheetLink;
  rows: TrackerRow[];
  acknowledged: string[];
  acknowledgedParts?: string[];
  cuts?: RecordedCut[];
  syncedAt: string;
}
export interface GitRepository {
  name: string;
  branch: string;
  description?: string;
  private?: boolean;
  updatedAt?: string;
}
export interface GitHubStatus {
  signedIn: boolean;
  login: string;
  name?: string;
  avatar?: string;
  canPrepare: boolean;
}
export interface GitCommit {
  sha: string;
  message: string;
  author: string;
  login?: string;
  date: string;
  avatar?: string;
}
export interface CommitPage {
  headSha: string;
  commits: GitCommit[];
  hasMore: boolean;
}
export interface GitSnapshot {
  commit: string;
  files: Record<string, string>;
  checkedAt: string;
  head?: GitCommit;
}
export interface GitSelection {
  repository: string;
  branch: string;
  assembly: string;
  configuration?: string;
}
export interface GitSource extends GitSelection, GitSnapshot {
  preparedCommit: string;
  assemblyFiles: string[];
  subassemblies?: { path: string; configuration: string; name: string }[];
  autoUpdate: boolean;
}
export interface PartSource {
  key: string;
  path: string;
  configuration: string;
  files: string[];
  fingerprint: string;
  geometry: string;
}
export interface CutHistory {
  id: string;
  partId: string;
  name: string;
  revision: string;
  cut: number;
  required: number;
  spare: number;
  material: string;
  at: string;
  commit?: string;
  reason: 'updated' | 'removed' | 'merged';
  successorId?: string;
  mergedInto?: string;
  stockThickness?: number | null;
  pdfUrl?: string;
  cutDate?: string;
}
export interface Project {
  version: 1;
  assemblyCopies?: number;
  teamBase?: import('./production').Assembly;
  teamSheetId?: string;
  reportSeed?: import('./teamReport').ReportState;
  displayMeshVersion?: number;
  sourceWarnings?: string[];
  exportBlocked?: boolean;
  partialImport?: boolean;
  name: string;
  source: string;
  importedAt: string;
  parts: Part[];
  defaultSpare?: number;
  demo?: boolean;
  trackerUrl?: string;
  googleSheet?: SheetLink;
  pendingCuts?: CutEvent[];
  pendingPartUpdates?: SheetPartUpdate[];
  gitSource?: GitSource;
  cutHistory?: CutHistory[];
  cutEvents?: RecordedCut[];
  recordedCommits?: GitCommit[];
}
export interface BomRow {
  name: string;
  material?: string;
  stockThickness?: number;
  revision?: string;
  quantity?: number;
  grain?: Grain;
  pdfUrl?: string;
}
export interface TrackerRow extends BomRow {
  partId?: string;
  cut?: number;
  spare?: number;
  notes?: string;
  reviewed?: boolean;
  subsystem?: string;
  cadFile?: string;
  cadUrl?: string;
  cutDate?: string;
  cutStatus?: string;
}
export interface ExportResult {
  directory: string;
  files: number;
  parts: number;
  partIds: string[];
  file?: string;
}
export interface RecentProject {
  id: string;
  name: string;
  source: string;
  importedAt?: string;
  filePath: string | null;
  openedAt: string;
  git?: GitSelection;
}
export interface Bridge {
  developmentWorkspace?(): Promise<{ project?: Project; settings: Record<string, string> } | null>;
  recentProjects(): Promise<RecentProject[]>;
  rememberProject(project: Project): Promise<RecentProject>;
  openRecentProject(id: string): Promise<Project>;
  forgetProject(id: string): Promise<RecentProject[]>;
  showProjectFolder(): Promise<void>;
  subassemblyCuts(source: GitSource): Promise<import('./production').ChildAssembly[]>;
  productionSetSheet(source: GitSelection, previous: string | null, id: string | null): Promise<void>;
  productionRead(source: GitSelection): Promise<import('./production').Remote>;
  shareStep(source: GitSource, head: string | null): Promise<{ head?: string; conflict?: boolean }>;
  productionWrite(
    source: GitSelection,
    head: string | null,
    assembly: import('./production').Assembly,
    spreadsheetId?: string,
    includeStep?: boolean
  ): Promise<{ head?: string; conflict?: boolean }>;
  nextLaunch(): Promise<GitSelection | 'project' | null>;
  onLaunch(callback: () => void): () => void;
  googleReport(
    input: string,
    project: Project | { gitSource: GitSelection; teamBase: true },
    preview: boolean | 'watch' | 'ensure'
  ): Promise<{
    spreadsheetId: string;
    url: string;
    rows?: TrackerRow[];
    formatted?: boolean;
    publication?: string;
    assemblyKey?: string;
  }>;
  githubStatus(): Promise<GitHubStatus>;
  checkForUpdate(): Promise<{ current: string; latest: string; newer: boolean; url: string }>;
  githubSignIn(token?: string): Promise<GitHubStatus>;
  githubUseExistingSignIn(): Promise<GitHubStatus>;
  githubCancelSignIn(): Promise<void>;
  githubSignOut(): Promise<GitHubStatus>;
  githubRepositories(): Promise<GitRepository[]>;
  githubBranches(repository: string): Promise<string[]>;
  githubBranchHeads(repository: string): Promise<{ name: string; sha: string }[]>;
  githubAssemblies(repository: string, branch: string): Promise<string[]>;
  githubCheckout(): Promise<{ repository: string; branch: string } | null>;
  githubCheck(source: GitSelection): Promise<GitSnapshot>;
  githubHistory(repository: string, ref: string, path: string | undefined, page: number): Promise<CommitPage>;
  onPreparationProgress?(callback: (value: PreparationStatus | null) => void): () => void;
  githubPrepare(source: GitSelection, commit?: string, team?: boolean): Promise<Project>;
  setTheme(theme: 'system' | 'light' | 'dark'): Promise<void>;
  setProjectName(name: string): Promise<void>;
  onMenuAction(callback: (command: string) => void): () => void;
  importStep(): Promise<Project | null>;
  openProject(forwarded?: boolean): Promise<Project | null>;
  prepareProject(project: Project): Promise<Project>;
  startupProject(): Promise<Project | null>;
  saveProject(project: Project, saveAs?: boolean): Promise<string | null>;
  importBom(): Promise<{ rows: BomRow[]; warnings: string[] } | null>;
  importTracker(): Promise<{ rows: TrackerRow[]; warnings: string[]; source?: GitSelection } | null>;
  exportTracker(project: Project): Promise<string | null>;
  openLink(url: string): Promise<void>;
  exportParts(project: Project, partIds?: string[]): Promise<ExportResult | null>;
  googleStatus(): Promise<GoogleStatus>;
  googlePrepareTeam(): Promise<boolean>;
  googleConfigure(): Promise<GoogleStatus>;
  googleSignIn(): Promise<GoogleStatus>;
  googleCancelSignIn(): Promise<void>;
  googleSignOut(): Promise<GoogleStatus>;
  googleFind(id: string, source: GitSelection): Promise<SheetSnapshot | null>;
  googleConnect(url: string, project: Project): Promise<SheetSnapshot>;
  googleCreate(project: Project): Promise<SheetSnapshot>;
  googleSync(link: SheetLink, events: CutEvent[], parts?: SheetPartUpdate[]): Promise<SheetSnapshot>;
  googleUpload(link: SheetLink, project: Project): Promise<SheetSnapshot>;
}
declare global {
  interface Window {
    cutpilot?: Bridge;
  }
}

export interface PreparationStatus {
  message: string;
  started: number;
  completed?: number;
  total?: number;
}
