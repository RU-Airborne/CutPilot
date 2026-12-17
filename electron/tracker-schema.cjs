const { headers } = require('../backend/tracker-format.json');
const HEADERS = [
  ...headers,
  'CutPilot ID',
  'Starting cut',
  'Starting key',
  'Part key',
  'Starting date',
  'Last synced cut',
];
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
const ref = (layout, key) => `INDIRECT("${String.fromCharCode(65 + layout[key])}"&ROW())`;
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
function partRow(p, _row, logTitle = 'CutPilot cuts', layout = MASTER) {
  checkedPart(p);
  const values = Array.from({ length: layout.headers.length }, () => cell(''));
  const set = (key, v) => {
    if (layout[key] !== undefined) values[layout[key]] = cell(v);
  };
  for (const key of ['id', 'name', 'revision', 'material', 'notes']) set(key, p[key] || '');
  set('required', p.quantity);
  set('spare', p.spare ?? 0);
  set('thickness', stockThickness(p));
  values[layout.pdf] = linkedCell(p.pdfUrl || '', p.pdfUrl, true);
  set('reviewed', layout === LEGACY ? !!p.reviewed : p.reviewed ? 'Ready' : 'Not Ready');
  set('baseline', p.cut);
  set('baselineKey', sheetKey(p.id, p.revision));
  set('baselineDate', p.cutDate || '');
  set('subsystem', p.subsystem || (p.assemblyPath || '').split('/').slice(1, -1).join(' / '));
  if (layout.cadFile !== undefined)
    values[layout.cadFile] = linkedCell(p.cadFile || p.sourceName || '', p.cadUrl);
  const r = (key) => ref(layout, key);
  const target = r('required') + (layout.spare !== undefined ? '+' + r('spare') : '');
  if (layout === MASTER) {
    set('cut', p.cut);
    set('syncedCut', p.cut);
  } else values[layout.cut] = formula(countFormula(logTitle, layout));
  values[layout.remaining] = formula(`=MAX(0,${target}-${r('cut')})`);
  values[layout.key] = formula(`=LEN(${r('id')})&":"&${r('id')}&":"&${r('revision')}`);
  if (layout === MASTER) {
    const display = displayFormulas(logTitle);
    values[layout.status] = formula(display.status);
    values[layout.date] = formula(display.date);
  }
  return { values };
}
// Existing master trackers used a different label and a text date. Recognize
// only those exact formulas when upgrading existing rows.
function displayFormulas(logTitle, previous = false) {
  const r = (key) => ref(MASTER, key),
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
  for (const layout of [MASTER, LEGACY])
    if (layout.headers.slice(0, layout.syncedCut).every((h, i) => value(rows[0]?.values?.[i]) === h))
      return layout;
  throw new Error('The parts tab has different columns. Restore its header row or use a new spreadsheet.');
}
module.exports = {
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
  validThickness,
  checkedPart,
  partRow,
  detectLayout,
  displayFormulas,
  countFormula,
};
