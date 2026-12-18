const { headers } = require('../backend/tracker-format.json');
const MAX_TRACKER_ROWS = 10001;
const HEADERS = [
  ...headers,
  'CutPilot ID',
  'Starting cut',
  'Starting key',
  'Part key',
  'Starting date',
  'Last synced cut',
];
// The visible branch tracker ends at Revision. The hidden columns hold sync
// state and the per-row numeric choices for the three dropdowns.
const BRANCH = {
  headers: [
    'Name',
    'Laser Cut Ready',
    'Required',
    'Spare',
    'Pieces cut',
    'Cut?',
    'Material',
    'Thickness (in)',
    'Grain Direction',
    'Angle (°)',
    'Date',
    'Review Comments',
    'Laser Operator(s)',
    'Date Cut',
    'Comments',
    'Revision',
    'CutPilot ID',
    'Starting cut',
    'Starting key',
    'Part key',
    'Starting date',
    'CAD File',
    'Subsystem',
    'Assembly key',
    'Last synced cut',
    'Starting operators',
    ...['Required', 'Spare', 'Pieces cut'].flatMap((h) => [h + ' +1', h + ' total', h + ' -1']),
    'Synced material',
  ],
  headerRow: 3,
  name: 0,
  reviewed: 1,
  required: 2,
  spare: 3,
  cut: 4,
  status: 5,
  material: 6,
  thickness: 7,
  grain: 8,
  grainAngle: 9,
  added: 10,
  reviewNotes: 11,
  operator: 12,
  date: 13,
  notes: 14,
  revision: 15,
  id: 16,
  baseline: 17,
  baselineKey: 18,
  key: 19,
  baselineDate: 20,
  cadFile: 21,
  subsystem: 22,
  scope: 23,
  syncedCut: 24,
  baselineOperators: 25,
  choices: 26,
  syncedMaterial: 35,
  catalog: 36,
  syncedGrain: 37,
};
const LEGACY_HEADERS = [
  'CutPilot ID',
  'Part',
  'Revision',
  'Material',
  'Thickness (mm)',
  'Required',
  'Pieces cut',
  'Remaining',
  'PDF link',
  'Ready to cut',
  'Notes',
  'Starting cut',
  'Starting key',
  'Part key',
];
const MASTER = {
  headers: HEADERS,
  name: 0,
  subsystem: 1,
  cadFile: 2,
  revision: 3,
  reviewed: 4,
  pdf: 5,
  material: 6,
  status: 7,
  date: 8,
  notes: 9,
  required: 10,
  spare: 11,
  cut: 12,
  remaining: 13,
  thickness: 14,
  id: 15,
  baseline: 16,
  baselineKey: 17,
  key: 18,
  baselineDate: 19,
  syncedCut: 20,
};
const LEGACY = {
  headers: LEGACY_HEADERS,
  id: 0,
  name: 1,
  revision: 2,
  material: 3,
  thickness: 4,
  required: 5,
  cut: 6,
  remaining: 7,
  pdf: 8,
  reviewed: 9,
  notes: 10,
  baseline: 11,
  baselineKey: 12,
  key: 13,
};
const quoted = (title) => `'${title.replace(/'/g, "''")}'`;
const cell = (value) => ({
  userEnteredValue:
    typeof value === 'boolean'
      ? { boolValue: value }
      : typeof value === 'number'
        ? { numberValue: value }
        : { stringValue: String(value ?? '') },
});
const formula = (value) => ({ userEnteredValue: { formulaValue: value } });
const value = (c) =>
  c?.effectiveValue?.stringValue ??
  c?.effectiveValue?.numberValue ??
  c?.effectiveValue?.boolValue ??
  c?.userEnteredValue?.stringValue ??
  c?.userEnteredValue?.numberValue ??
  c?.userEnteredValue?.boolValue ??
  '';
const sheetKey = (id, revision) => `${id.length}:${id}:${revision || ''}`;
const stockThickness = (p) => p.stockThickness ?? p.thickness ?? '';
const validThickness = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1000;
const sheetThickness = (p, inches) => {
  const n = stockThickness(p);
  return inches && n !== '' ? Number((n / 25.4).toPrecision(14)) : n;
};
function columnName(count) {
  let name = '';
  for (let n = count; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}
const ref = (layout, key) => `INDIRECT("${columnName(layout[key] + 1)}"&ROW())`;
function checkedPart(p) {
  if (
    !p ||
    typeof p.id !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(p.id) ||
    typeof p.name !== 'string' ||
    typeof p.revision !== 'string' ||
    p.revision.length > 100
  )
    throw new Error('Invalid part identity.');
  const spare = p.spare ?? 0;
  if (
    !Number.isInteger(p.quantity) ||
    p.quantity < 1 ||
    p.quantity > 100000 ||
    !Number.isInteger(spare) ||
    spare < 0 ||
    p.quantity + spare > 100000 ||
    !Number.isInteger(p.cut) ||
    p.cut < 0 ||
    p.cut > 100000
  )
    throw new Error('Invalid part quantities.');
  if (stockThickness(p) !== '' && !validThickness(stockThickness(p)))
    throw new Error('Invalid sheet thickness.');
  return p;
}
function linkedCell(text, url, allowPlainText = false) {
  const c = cell(text);
  if (!url) return c;
  if (URL.canParse(url)) {
    const parsed = new URL(url);
    if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
      c.userEnteredFormat = { textFormat: { link: { uri: url } } };
      return c;
    }
  }
  if (allowPlainText) return c; // Older projects can store a PDF filename or label here.
  throw new Error('Invalid CAD link.');
}
function countFormula(logTitle, layout = MASTER) {
  const r = (key) => ref(layout, key),
    log = quoted(logTitle);
  return `=IF(${r('baselineKey')}=${r('key')},${r('baseline')},0)+IFERROR(VLOOKUP(${r('key')},${log}!G:H,2,FALSE),0)`;
}
const grainDirections = ['Parallel', 'Perpendicular', 'Free'];
function grainLabel(part) {
  const label = grainDirections.find((choice) => choice.toLowerCase() === part.grain);
  if (!label && part.grain !== undefined) throw new Error('Invalid grain direction.');
  return label || '';
}
// Check the cell's type before reading it. The automatic Cut? formula reads Pieces cut,
// so only consult the checkbox value if a user has replaced its formula with a boolean.
const branchCutFormula = (() => {
  const r = (key) => ref(BRANCH, key);
  const status = r('status'),
    saved = r('syncedCut');
  const target = r('required') + '+' + r('spare');
  return `=IF(ISFORMULA(${status}),${saved},IF(${status},MAX(${saved},${target}),${saved}))`;
})();
function partRow(p, logTitle = 'CutPilot cuts', layout = MASTER, scope = '', inches = layout !== LEGACY) {
  checkedPart(p);
  const values = Array.from({ length: layout.headers.length }, () => cell(''));
  const set = (key, v) => {
    if (layout[key] !== undefined) values[layout[key]] = cell(v);
  };
  for (const key of ['id', 'name', 'revision', 'material', 'notes']) set(key, p[key] || '');
  set('grain', grainLabel(p));
  set('grainAngle', Number.isFinite(p.grainAngle) ? p.grainAngle : '');
  set('syncedMaterial', p.material || '');
  set('required', p.quantity);
  set('spare', p.spare ?? 0);
  set('thickness', sheetThickness(p, inches));
  if (layout.pdf !== undefined) values[layout.pdf] = linkedCell(p.pdfUrl || '', p.pdfUrl, true);
  set('reviewed', layout !== MASTER ? !!p.reviewed : p.reviewed ? 'Ready' : 'Not Ready');
  set('baseline', p.cut);
  set('scope', scope);
  set('baselineKey', (layout === BRANCH ? scope + ':' : '') + sheetKey(p.id, p.revision));
  set('baselineDate', p.cutDate || '');
  set('subsystem', p.subsystem || (p.assemblyPath || '').split('/').slice(1, -1).join(' / '));
  if (layout.cadFile !== undefined)
    values[layout.cadFile] = linkedCell(p.cadFile || p.sourceName || '', p.cadUrl);
  const r = (key) => ref(layout, key);
  const target = r('required') + (layout.spare !== undefined ? '+' + r('spare') : '');
  if (layout !== LEGACY) {
    set('cut', p.cut);
    set('syncedCut', p.cut);
  } else values[layout.cut] = formula(countFormula(logTitle, layout));
  if (layout.remaining !== undefined) values[layout.remaining] = formula(`=MAX(0,${target}-${r('cut')})`);
  values[layout.key] = formula(
    `=${layout === BRANCH ? r('scope') + '&":"&' : ''}LEN(${r('id')})&":"&${r('id')}&":"&${r('revision')}`
  );
  if (layout === BRANCH) {
    const log = quoted(logTitle);
    values[layout.name] = linkedCell(p.name, p.cadUrl);
    set('baselineOperators', p.operators || '');
    values[layout.cut] = formula(branchCutFormula);
    values[layout.status] = formula(`=${r('cut')}=${target}`);
    const recorded = `IFERROR(FILTER(${log}!E2:E,${log}!B2:B=${r('key')},${log}!C2:C>0,REGEXMATCH(${log}!E2:E,"@")),"")`;
    const baseline = `IF(${r('baselineKey')}=${r('key')},${r('baselineOperators')},"")`;
    values[layout.operator] = formula(
      `=IF(${r('cut')}<=0,"",IFERROR(TEXTJOIN(", ",TRUE,UNIQUE(TRANSPOSE(SPLIT(TEXTJOIN(", ",TRUE,${baseline},${recorded}),", ")))),""))`
    );
    values[layout.date] = formula(displayFormulas(logTitle, false, layout).date);
  }
  if (layout === MASTER) {
    const display = displayFormulas(logTitle);
    values[layout.status] = formula(display.status);
    values[layout.date] = formula(display.date);
  }
  return { values };
}
// Existing master trackers used a different label and a text date. Recognize
// only those exact formulas when upgrading existing rows.
function displayFormulas(logTitle, previous = false, layout = MASTER) {
  const r = (key) => ref(layout, key),
    log = quoted(logTitle),
    target = r('required') + '+' + r('spare');
  const status = `=IF(${r('cut')}>=${target},"Cut Successfully",IF(${r('cut')}>0,"${previous ? 'Partly Cut' : 'Cut In-Progress'}","Uncut"))`;
  const oldDate = `=IF(${r('cut')}<=0,"",IFERROR(LEFT(INDEX(SORT(FILTER(${log}!D2:D,${log}!B2:B=${r('key')},${log}!C2:C>0),1,FALSE),1),10),IF(${r('baselineKey')}=${r('key')},${r('baselineDate')},"")))`;
  const date = previous
    ? oldDate
    : `=IFERROR(LET(stamp,${oldDate.slice(1)},IF(stamp="","",DATE(VALUE(LEFT(stamp,4)),VALUE(MID(stamp,6,2)),VALUE(MID(stamp,9,2))))),"")`;
  return { status, date };
}
function detectLayout(rows) {
  for (const layout of [MASTER, LEGACY, BRANCH])
    if (
      layout.headers.slice(0, layout === MASTER ? MASTER.syncedCut : undefined).every((h, i) => {
        const actual = value(rows[layout.headerRow ?? 0]?.values?.[i]);
        return actual === h || (layout === MASTER && i === MASTER.thickness && actual === 'Thickness (mm)');
      })
    )
      return layout;
  throw new Error('The parts tab has different columns. Restore its header row or use a new spreadsheet.');
}
module.exports = {
  columnName,
  BRANCH,
  MAX_TRACKER_ROWS,
  HEADERS,
  LEGACY_HEADERS,
  MASTER,
  LEGACY,
  quoted,
  cell,
  formula,
  value,
  sheetKey,
  stockThickness,
  sheetThickness,
  validThickness,
  checkedPart,
  grainLabel,
  grainDirections,
  partRow,
  detectLayout,
  displayFormulas,
  countFormula,
  branchCutFormula,
};
