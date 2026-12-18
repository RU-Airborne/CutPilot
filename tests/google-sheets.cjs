const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  GoogleSheets,
  spreadsheetId,
  cell,
  sheetKey,
  BRANCH,
  MASTER,
  LEGACY,
  HEADERS,
  initialRequests,
} = require('../electron/google-sheets.cjs');
const ID = 'spreadsheet_12345678901234567890';
const project = () => ({
  name: 'Wing',
  parts: [
    {
      id: 'rib_01',
      name: 'Rib 1',
      revision: 'A',
      material: 'Balsa',
      thickness: 3,
      grain: 'parallel',
      grainAngle: 0,
      quantity: 1,
      cut: 0,
      included: true,
      reviewed: true,
      notes: '',
      pdfUrl: 'https://example.com/rib.pdf',
    },
  ],
});
class FakeSheets {
  constructor() {
    this.sheets = [
      {
        properties: { sheetId: 0, title: 'Team notes', gridProperties: { rowCount: 100, columnCount: 20 } },
        data: [{ rowData: [{ values: [cell('Keep this data')] }] }],
      },
    ];
    this.posts = [];
    this.failAfterAppend = false;
  }
  meta() {
    return {
      spreadsheetId: ID,
      properties: { title: 'Shared wing' },
      sheets: this.sheets.map((s) => ({
        properties: s.properties,
        protectedRanges: s.protectedRanges,
        developerMetadata: s.developerMetadata,
      })),
    };
  }
  request = async (route, options = {}) => {
    const url = new URL(route, 'https://sheets.googleapis.com/v4');
    if (options.method === 'POST') {
      this.posts.push(structuredClone(options.body));
      if (url.pathname === '/spreadsheets') {
        this.sheets = options.body.sheets.map((s) => ({ ...s, data: [{ rowData: [] }] }));
        return this.meta();
      }
      let appended = false;
      for (const request of options.body.requests) {
        if (request.createDeveloperMetadata) {
          const m = request.createDeveloperMetadata.developerMetadata;
          assert(
            !this.sheets.some((s) => s.developerMetadata?.some((entry) => entry.metadataId === m.metadataId)),
            'Duplicate metadata ID'
          );
          const sheet = this.sheets.find((s) => s.properties.sheetId === m.location.sheetId);
          (sheet.developerMetadata ??= []).push(structuredClone(m));
        }
        if (request.updateDeveloperMetadata) {
          const u = request.updateDeveloperMetadata;
          const m = this.sheets
            .flatMap((s) => s.developerMetadata ?? [])
            .find((m) => m.metadataId === u.dataFilters[0].developerMetadataLookup.metadataId);
          assert(m);
          Object.assign(m, u.developerMetadata);
        }
        if (request.updateDimensionProperties?.range.dimension === 'ROWS') {
          const { range, properties } = request.updateDimensionProperties;
          const sheet = this.sheets.find((s) => s.properties.sheetId === range.sheetId);
          const sizes = (sheet.data[0].rowMetadata ??= []);
          for (
            let row = range.startIndex;
            row < (range.endIndex ?? sheet.properties.gridProperties.rowCount);
            row++
          )
            sizes[row] = { ...sizes[row], ...properties };
        }
        if (request.addSheet) {
          const properties = request.addSheet.properties;
          assert(!this.sheets.some((s) => s.properties.title === properties.title));
          this.sheets.push({ properties, data: [{ rowData: [] }] });
        }
        if (request.updateSheetProperties) {
          const u = request.updateSheetProperties,
            s = this.sheets.find((s) => s.properties.sheetId === u.properties.sheetId);
          assert(s);
          s.properties.gridProperties = { ...s.properties.gridProperties, ...u.properties.gridProperties };
        }
        if (request.updateCells) {
          const u = request.updateCells,
            s = this.sheets.find((s) => s.properties.sheetId === u.start.sheetId);
          assert(s);
          u.rows.forEach((row, r) => {
            const index = u.start.rowIndex + r;
            s.data[0].rowData[index] ??= { values: [] };
            row.values.forEach(
              (v, c) => (s.data[0].rowData[index].values[u.start.columnIndex + c] = structuredClone(v))
            );
          });
        }
        if (request.appendCells) {
          const u = request.appendCells,
            s = this.sheets.find((s) => s.properties.sheetId === u.sheetId);
          assert(s);
          s.data[0].rowData.push(...structuredClone(u.rows));
          appended = true;
        }
      }
      if (appended && this.failAfterAppend) {
        this.failAfterAppend = false;
        throw new Error('Response lost after server committed the append');
      }
      return {};
    }
    if (url.pathname.endsWith('/values:batchGet'))
      return {
        valueRanges: url.searchParams.getAll('ranges').map((range) => {
          const [, title, , lastRow] = range.match(/^'((?:[^']|'')+)'(?:!A1:([A-Z]+)(\d+))?$/) || [];
          const sheet = this.sheets.find((s) => s.properties.title === title?.replace(/''/g, "'"));
          assert(sheet, `Unknown range ${range}`);
          const formula = url.searchParams.get('valueRenderOption') === 'FORMULA';
          return {
            values: sheet.data[0].rowData
              .slice(0, lastRow ? Number(lastRow) : undefined)
              .map((row) =>
                (row?.values || []).map((c) =>
                  formula && c?.userEnteredValue?.formulaValue
                    ? c.userEnteredValue.formulaValue
                    : (c?.effectiveValue?.stringValue ??
                      c?.userEnteredValue?.stringValue ??
                      c?.userEnteredValue?.numberValue ??
                      c?.userEnteredValue?.boolValue ??
                      '')
                )
              ),
          };
        }),
      };
    if (url.searchParams.get('includeGridData')) return { sheets: structuredClone(this.sheets) };
    return structuredClone(this.meta());
  };
  log() {
    return this.sheets.find((s) => s.properties.title === 'CutPilot cuts').data[0].rowData;
  }
  parts() {
    return this.sheets.find((s) => s.properties.title === 'CutPilot').data[0].rowData;
  }
}
const event = (id, delta = 1) => ({ id, partId: 'rib_01', revision: 'A', delta, at: '2026-11-23T12:00:00Z' });
async function legacyTracker(p = project()) {
  const fake = new FakeSheets();
  fake.sheets.push(
    {
      properties: { sheetId: 1, title: 'CutPilot', gridProperties: { rowCount: 1001, columnCount: 14 } },
      data: [{ rowData: [] }],
    },
    {
      properties: { sheetId: 2, title: 'CutPilot cuts', gridProperties: { rowCount: 1000, columnCount: 8 } },
      data: [{ rowData: [] }],
    }
  );
  await fake.request(`/spreadsheets/${ID}:batchUpdate`, {
    method: 'POST',
    body: { requests: initialRequests(p.parts, 1, 2, 'CutPilot cuts', LEGACY) },
  });
  return {
    fake,
    sheets: new GoogleSheets(fake.request),
    link: { spreadsheetId: ID, partSheetId: 1, logSheetId: 2 },
  };
}

test('link creates tracker tabs and leaves existing tabs and PDF links intact', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    before = structuredClone(fake.sheets[0]);
  const snapshot = await sheets.connect(`https://docs.google.com/spreadsheets/d/${ID}/edit`, project());
  assert.deepEqual(fake.sheets[0], before);
  assert.equal(snapshot.rows[0].pdfUrl, 'https://example.com/rib.pdf');
  assert.equal(snapshot.rows[0].cut, 0);
  assert.equal(snapshot.rows[0].reviewed, true);
  assert.equal(fake.parts()[1].values[MASTER.cut].userEnteredValue.numberValue, 0);
  assert.equal(fake.parts()[1].values[MASTER.id].userEnteredValue.stringValue, 'rib_01');
});
test('create spreadsheet uploads project metadata without CAD meshes', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const p = project();
  p.parts[0].mesh = { vertices: [1, 2, 3], indices: [0, 0, 0] };
  const result = await sheets.create(p);
  assert.equal(result.rows.length, 1);
  assert(!JSON.stringify(fake.posts).includes('vertices'));
  assert.equal(fake.sheets.length, 2);
});
test('uploading part details preserves a drawing link edited directly in the master sheet', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project(),
    { link } = await sheets.connect(ID, p);
  const fileCell = {
    userEnteredValue: { stringValue: 'Shop drawing' },
    userEnteredFormat: { textFormat: { link: { uri: 'https://example.com/revised.pdf' } } },
  };
  fake.parts()[1].values[MASTER.pdf] = structuredClone(fileCell);
  p.parts[0].material = 'Plywood';
  const latest = await sheets.upload(link, p);
  assert.equal(latest.rows[0].material, 'Plywood');
  assert.equal(latest.rows[0].pdfUrl, 'https://example.com/revised.pdf');
  assert.deepEqual(fake.parts()[1].values[MASTER.pdf], fileCell);
});
test('relinking an existing tracker preserves its counts and does not write', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  const { link } = await sheets.connect(ID, p);
  await sheets.sync(link, [event('existing-cut-00001')], '');
  const before = structuredClone(fake.sheets),
    posts = fake.posts.length;
  const linked = await sheets.connect(ID, p);
  assert.equal(linked.rows[0].cut, 1);
  assert.equal(fake.posts.length, posts);
  assert.deepEqual(fake.sheets, before);
});
test('the generated tracker uses the SA26 colours, date format, dropdowns and column widths', () => {
  const { masterFormatRequests } = require('../electron/tracker-format.cjs');
  const requests = masterFormatRequests(5);
  const formats = requests.flatMap((r) => (r.repeatCell ? [r.repeatCell] : []));
  const block = (col, start, end) =>
    formats.find(
      (r) =>
        r.range.startColumnIndex === col && r.range.startRowIndex === start && r.range.endColumnIndex === end
    );
  const fromRgb = (c) =>
    [c.red, c.green, c.blue]
      .map((v) =>
        Math.round(v * 255)
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
      .toUpperCase();
  assert.equal(fromRgb(block(1, 0, 2).cell.userEnteredFormat.backgroundColor), '356854');
  const header = block(0, 0, 15).cell.userEnteredFormat;
  assert.equal(header.textFormat.fontFamily, 'Arial');
  assert.equal(header.textFormat.fontSize, 12);
  assert.equal(header.textFormat.bold, true);
  assert.equal(block(0, 1, 15).cell.userEnteredFormat.textFormat.fontSize, 10);
  assert.deepEqual(block(8, 1, 9).cell.userEnteredFormat.numberFormat, {
    type: 'DATE',
    pattern: 'mm/dd/yyyy',
  });
  const rules = requests.flatMap((r) =>
    r.addConditionalFormatRule ? [r.addConditionalFormatRule.rule] : []
  );
  assert.deepEqual(rules.map((r) => fromRgb(r.booleanRule.format.backgroundColor)).sort(), [
    'D9EAD3',
    'F6F8F9',
    'FCE5CD',
    'FFF2CC',
  ]);
  const lists = requests.flatMap((r) => (r.setDataValidation ? [r.setDataValidation] : []));
  assert.deepEqual(
    lists.map((r) => r.range.startColumnIndex),
    [1, 4, 6, 7, 8]
  );
  assert.deepEqual(
    lists.find((r) => r.range.startColumnIndex === 7).rule.condition.values.map((v) => v.userEnteredValue),
    ['Cut Successfully', 'Cut In-Progress', 'Uncut', 'Cut Failure']
  );
  const widths = requests.flatMap((r) =>
    r.updateDimensionProperties?.range.dimension === 'COLUMNS'
      ? [r.updateDimensionProperties.properties.pixelSize]
      : []
  );
  assert.deepEqual(widths.slice(0, 10), [193, 152, 132, 185, 88, 393, 102, 139, 117, 280]);
});
test('an earlier master tracker upgrades once and keeps cut history and links', async () => {
  const { displayFormulas } = require('../electron/tracker-schema.cjs');
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  Object.assign(p.parts[0], {
    cut: 1,
    quantity: 3,
    cutDate: '2026-11-21',
    notes: 'Long comment on a part. '.repeat(10),
  });
  const { link } = await sheets.connect(ID, p);
  const sheet = fake.sheets.find((s) => s.properties.sheetId === link.partSheetId),
    marker = sheet.developerMetadata[0];
  assert(sheet.data[0].rowMetadata[1].pixelSize > 30);
  const old = displayFormulas('CutPilot cuts', true),
    cells = fake.parts()[1].values;
  cells[MASTER.status] = { userEnteredValue: { formulaValue: old.status } };
  cells[MASTER.date] = { userEnteredValue: { formulaValue: old.date } };
  marker.metadataValue = 'sa26-1';
  const log = structuredClone(fake.log());
  const current = await sheets.sync(link, [], '');
  assert.equal(current.rows[0].cut, 1);
  assert.equal(current.rows[0].cutDate, '2026-11-21');
  assert.deepEqual(fake.log(), log);
  assert.equal(cells[MASTER.pdf].userEnteredFormat.textFormat.link.uri, p.parts[0].pdfUrl);
  assert.equal(cells[MASTER.status].userEnteredValue.formulaValue, displayFormulas('CutPilot cuts').status);
  assert.equal(cells[MASTER.date].userEnteredValue.formulaValue, displayFormulas('CutPilot cuts').date);
  assert.equal(sheet.developerMetadata.length, 1);
  assert.equal(
    fake.posts.at(-1).requests.some((r) => r.addConditionalFormatRule),
    false
  );
  const writes = fake.posts.length;
  await sheets.sync(link, [], '');
  assert.equal(fake.posts.length, writes);
});
test('an unpublished revision retries its first cut without duplicating the row or its baseline', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project(),
    { link } = await sheets.connect(ID, p);
  const u = {
    id: 'review-operation-0001',
    part: { ...p.parts[0], revision: 'B', quantity: 5, cut: 2 },
    allowCreate: true,
    publishReview: true,
  };
  const change = { ...event('cut-new-revision-001'), revision: 'B' };
  fake.failAfterAppend = true;
  await assert.rejects(sheets.sync(link, [change], 'operator', [u]), /Response lost/);
  const retried = await sheets.sync(link, [change], 'operator', [u]);
  assert.deepEqual(
    retried.rows.map((r) => [r.revision, r.cut]),
    [
      ['A', 0],
      ['B', 3],
    ]
  );
  assert.deepEqual(retried.acknowledgedParts, [u.id]);
  assert.deepEqual(
    retried.cuts.map((e) => [e.id, e.by]),
    [[change.id, 'operator']]
  );
  assert.equal(fake.log().length, 3);
});
test('blank top rows never permit overwriting data further down an existing tracker', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  await sheets.connect(ID, project());
  const parts = fake.parts(),
    log = fake.log();
  parts[5] = parts[1];
  parts[0] = {};
  parts[1] = {};
  log[0] = {};
  const before = structuredClone(fake.sheets),
    posts = fake.posts.length;
  await assert.rejects(sheets.connect(ID, project()), /different columns/);
  assert.equal(fake.posts.length, posts);
  assert.deepEqual(fake.sheets, before);
});
test('a formula displaying an empty string still counts as existing sheet data', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  await sheets.connect(ID, project());
  fake.parts().splice(0, fake.parts().length, {
    values: [{ userEnteredValue: { formulaValue: '=""' }, effectiveValue: { stringValue: '' } }],
  });
  fake.log().splice(0);
  const before = structuredClone(fake.sheets),
    posts = fake.posts.length;
  await assert.rejects(sheets.connect(ID, project()), /different columns/);
  assert.equal(fake.posts.length, posts);
  assert.deepEqual(fake.sheets, before);
});
test('an incomplete emptiness check never initializes existing tracker tabs', async () => {
  const fake = new FakeSheets(),
    first = new GoogleSheets(fake.request);
  await first.connect(ID, project());
  const sheets = new GoogleSheets((route, options) =>
      route.includes('values:batchGet') ? {} : fake.request(route, options)
    ),
    posts = fake.posts.length;
  await assert.rejects(sheets.connect(ID, project()), /Could not check/);
  assert.equal(fake.posts.length, posts);
});
test('concurrent cutting updates add together, including extra pieces', async () => {
  const fake = new FakeSheets(),
    a = new GoogleSheets(fake.request),
    b = new GoogleSheets(fake.request);
  const { link } = await a.connect(ID, project());
  await Promise.all([
    a.sync(link, [event('operator-one-0001')], 'one@example.com'),
    b.sync(link, [event('operator-two-0001')], 'two@example.com'),
  ]);
  const latest = await a.sync(link, [], '');
  assert.equal(latest.rows[0].cut, 2);
  assert.equal(fake.log().length, 3);
});
test('an uncertain response can be retried without counting the cut twice', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    { link } = await sheets.connect(ID, project());
  fake.failAfterAppend = true;
  await assert.rejects(sheets.sync(link, [event('retry-event-00001')], 'one@example.com'), /Response lost/);
  const latest = await sheets.sync(link, [event('retry-event-00001')], 'one@example.com');
  assert.equal(latest.rows[0].cut, 1);
  assert.deepEqual(latest.acknowledged, ['retry-event-00001']);
  assert.equal(fake.log().length, 2);
});
test('duplicate events from two clients count once, but conflicting IDs fail', async () => {
  const fake = new FakeSheets(),
    a = new GoogleSheets(fake.request),
    b = new GoogleSheets(fake.request),
    { link } = await a.connect(ID, project());
  await Promise.all([
    a.sync(link, [event('same-event-00001')], ''),
    b.sync(link, [event('same-event-00001')], ''),
  ]);
  assert.equal((await a.sync(link, [], '')).rows[0].cut, 1);
  await assert.rejects(a.sync(link, [event('same-event-00001', 2)], ''), /conflicts/);
});
test('uploading part details preserves recorded cuts and their baseline', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  p.parts[0].cut = 2;
  const { link } = await sheets.connect(ID, p);
  await sheets.sync(link, [event('more-cuts-000001')], '');
  p.parts[0].cut = 0;
  p.parts[0].material = 'Plywood';
  const latest = await sheets.upload(link, p);
  assert.equal(latest.rows[0].cut, 3);
  assert.equal(latest.rows[0].material, 'Plywood');
  assert.equal(fake.parts()[1].values[MASTER.baseline].userEnteredValue.numberValue, 2);
});
test('a new revision gets separate progress and old events cannot be redirected', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project(),
    { link } = await sheets.connect(ID, p);
  await sheets.sync(link, [event('revision-a-00001')], '');
  p.parts[0].revision = 'B';
  p.parts[0].cut = 0;
  const next = await sheets.upload(link, p);
  assert.deepEqual(
    next.rows.map((r) => [r.revision, r.cut]),
    [
      ['A', 1],
      ['B', 0],
    ]
  );
  await assert.rejects(
    sheets.sync(link, [{ ...event('wrong-rev-000001'), revision: 'C' }], ''),
    /missing part or changed revision/
  );
});
test('modified remaining formulas and duplicate part keys stop sync', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    { link } = await sheets.connect(ID, project());
  const saved = fake.parts()[1].values[MASTER.remaining];
  fake.parts()[1].values[MASTER.remaining] = cell(123);
  await assert.rejects(sheets.sync(link, [], ''), /formula/);
  fake.parts()[1].values[MASTER.remaining] = saved;
  fake.parts().push(structuredClone(fake.parts()[1]));
  await assert.rejects(sheets.sync(link, [], ''), /Duplicate part/);
});
test('URLs and cells cannot inject arbitrary endpoints or spreadsheet formulas', async () => {
  for (const url of ['https://evil.example/spreadsheets/d/' + ID, 'file:///tmp/a', 'abc'])
    assert.throws(() => spreadsheetId(url));
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  p.parts[0].name = '=IMPORTDATA("https://example.com")';
  await sheets.connect(ID, p);
  assert.equal(fake.parts()[1].values[MASTER.name].userEnteredValue.stringValue, p.parts[0].name);
  assert.equal(sheetKey('rib_01', 'A'), '6:rib_01:A');
});

test('each part keeps its own stock thickness through upload and readback', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  p.parts[0].stockThickness = 3.175;
  p.parts.push({ ...p.parts[0], id: 'rib_02', stockThickness: 6.35 });
  const snapshot = await sheets.connect(ID, p);
  assert.deepEqual(
    snapshot.rows.map((r) => r.stockThickness),
    [3.175, 6.35]
  );
  p.parts[0].stockThickness = 1.5875;
  p.parts[0].reviewed = false;
  const result = await sheets.upload(snapshot.link, p);
  assert.deepEqual(
    result.rows.map((r) => r.stockThickness),
    [1.5875, 6.35]
  );
  assert.equal(result.rows[0].reviewed, false);
  fake.parts()[1].values[MASTER.thickness] = cell('1/8');
  await assert.rejects(sheets.read(snapshot.link), /positive number in inches/);
});

test('the master format retains the sample columns, spare targets and CAD hyperlinks', async () => {
  assert.deepEqual(HEADERS.slice(0, 10), [
    'Part Name',
    'Subsystem',
    'CAD File',
    'Version of Lasercut Part',
    'Cut Ready?',
    'Lasercut File',
    'Material',
    'Cut Status',
    'Date Cut',
    'Comments',
  ]);
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  Object.assign(p.parts[0], {
    quantity: 4,
    spare: 2,
    subsystem: 'Wing',
    cadFile: 'Rib.SLDPRT',
    cadUrl: 'https://github.com/team/cad/blob/main/Rib.SLDPRT',
  });
  const snapshot = await sheets.connect(ID, p);
  assert.equal(snapshot.rows[0].quantity, 4);
  assert.equal(snapshot.rows[0].spare, 2);
  assert.equal(snapshot.rows[0].subsystem, 'Wing');
  assert.equal(snapshot.rows[0].cadUrl, p.parts[0].cadUrl);
  assert(
    fake
      .parts()[1]
      .values[
        MASTER.remaining
      ].userEnteredValue.formulaValue.includes('INDIRECT("K"&ROW())+INDIRECT("L"&ROW())')
  );
  const cut = await sheets.sync(snapshot.link, [event('dated-cut-event-001', 4)], '');
  assert.equal(cut.rows[0].cutDate, '2026-11-23');
  assert.equal(
    (await sheets.sync(snapshot.link, [event('clear-cut-event-001', -4)], '')).rows[0].cutDate,
    ''
  );
});
test('legacy trackers remain readable and migrate only on upload, retaining row gaps and history', async () => {
  const p = project();
  p.parts[0].cut = 2;
  const { fake, sheets, link } = await legacyTracker(p);
  const gapRow = fake.parts().pop();
  fake.parts()[5] = gapRow;
  const posts = fake.posts.length;
  assert.equal((await sheets.read(link)).rows[0].cut, 2);
  assert.equal(fake.posts.length, posts);
  await sheets.sync(link, [event('legacy-extra-cut-001')], '');
  const log = structuredClone(fake.log()),
    notes = structuredClone(fake.sheets[0]);
  p.parts[0].spare = 2;
  p.parts[0].cut = 0;
  const next = await sheets.upload(link, p);
  assert.equal(next.rows.length, 1);
  assert.equal(next.rows[0].cut, 3);
  assert.equal(next.rows[0].spare, 2);
  assert.equal(fake.parts()[5].values[MASTER.baseline].userEnteredValue.numberValue, 2);
  assert.equal(fake.parts()[1].values[MASTER.id].userEnteredValue.stringValue, '');
  assert.deepEqual(fake.log(), log);
  assert.deepEqual(fake.sheets[0], notes);
  assert.equal((await sheets.sync(link, [event('after-migration-001')], '')).rows[0].cut, 4);
});
test('migration does not make a baseline from an older revision count toward an edited revision', async () => {
  const p = project();
  p.parts[0].cut = 3;
  const { fake, sheets, link } = await legacyTracker(p);
  fake.parts()[1].values[LEGACY.revision] = cell('B');
  p.parts[0].revision = 'B';
  p.parts[0].cut = 0;
  assert.equal((await sheets.upload(link, p)).rows[0].cut, 0);
  assert.equal(
    fake.parts()[1].values[MASTER.baselineKey].userEnteredValue.stringValue,
    sheetKey('rib_01', 'A')
  );
});
test('migration preserves custom columns and notes by refusing to overwrite them', async () => {
  for (const extraColumn of [true, false]) {
    const { fake, sheets, link } = await legacyTracker();
    if (extraColumn) {
      fake.sheets[1].properties.gridProperties.columnCount = 17;
      fake.parts()[1].values[16] = cell('Custom team note');
    } else fake.parts()[4] = { values: [cell(''), cell('Keep this note')] };
    const before = structuredClone(fake.sheets),
      posts = fake.posts.length;
    await assert.rejects(sheets.upload(link, project()), /extra columns or notes/);
    assert.deepEqual(fake.sheets, before);
    assert.equal(fake.posts.length, posts);
  }
});
test('relinking an empty legacy-sized tab expands it for the master layout', async () => {
  const { fake, sheets } = await legacyTracker();
  fake.parts().splice(0);
  fake.log().splice(0);
  const next = await sheets.connect(ID, project());
  assert.equal(next.rows.length, 1);
  assert.equal(fake.sheets[1].properties.gridProperties.columnCount, HEADERS.length);
});
test('a new material allocation has an independent cut log without copying original cuts', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  p.parts[0].quantity = 4;
  p.parts[0].cut = 2;
  const { link } = await sheets.connect(ID, p);
  p.parts[0].quantity = 2;
  p.parts.push({ ...p.parts[0], id: 'ply', material: 'Plywood', cut: 0, reviewed: false });
  const next = await sheets.upload(link, p);
  assert.deepEqual(
    next.rows.map((r) => [r.partId, r.quantity, r.cut]),
    [
      ['rib_01', 2, 2],
      ['ply', 2, 0],
    ]
  );
  const cut = await sheets.sync(link, [{ ...event('ply-cut-event-0001'), partId: 'ply' }], '');
  assert.deepEqual(
    cut.rows.map((r) => r.cut),
    [2, 1]
  );
});

test('a set change writes only Required, leaving both pieces cut intact across a lost response', async () => {
  const p = project(),
    fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  p.parts[0].cut = 2;
  const { link } = await sheets.connect(ID, p);
  const update = {
    id: 'quantity-change-0001',
    quantityId: 'quantity-change-0001',
    publishReview: false,
    allowCreate: false,
    part: { ...p.parts[0], quantity: 2, spare: 3, cut: 0, material: 'Other stock' },
  };
  fake.failAfterAppend = true;
  await assert.rejects(sheets.sync(link, [], 'maker', [update]), /Response lost/);
  const edits = fake.posts.at(-1).requests.filter((r) => r.updateCells);
  assert.deepEqual(
    edits.map((r) => r.updateCells.start.columnIndex),
    [10]
  );
  assert.equal(fake.parts()[1].values[MASTER.required].userEnteredValue.numberValue, 2);
  const retry = await sheets.sync(link, [], 'maker', [update]);
  assert.deepEqual(retry.acknowledgedParts, [update.id]);
  const { quantity, spare, cut, material } = retry.rows[0];
  assert.deepEqual([quantity, spare, cut, material], [2, 0, 2, 'Balsa']);
  assert.deepEqual(retry.cuts, []);
  fake.parts()[1].values[MASTER.required] = cell(3);
  assert.equal((await sheets.sync(link, [], 'maker', [update])).rows[0].quantity, 3);
});

test('comment-only edits sync independently of stock, readiness, and cuts, including after a lost reply', async () => {
  const p = project(),
    fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const { link } = await sheets.connect(ID, p);
  const update = {
    id: 'comment-change-0001',
    commentId: 'comment-change-0001',
    publishReview: false,
    allowCreate: false,
    part: {
      ...p.parts[0],
      notes: 'Use the revised cutting jig.',
      reviewed: false,
      material: 'Unpublished stock',
    },
  };
  fake.failAfterAppend = true;
  await assert.rejects(sheets.sync(link, [], 'maker', [update]), /Response lost/);
  assert.equal(fake.parts()[1].values[MASTER.notes].userEnteredValue.stringValue, update.part.notes);
  fake.parts()[1].values[MASTER.notes] = cell('Newer comment in Sheets.');
  const retry = await sheets.sync(link, [], 'maker', [update]);
  assert.deepEqual(retry.acknowledgedParts, [update.id]);
  assert.equal(retry.rows[0].notes, 'Newer comment in Sheets.');
  assert.equal(retry.rows[0].material, 'Balsa');
  assert.equal(retry.rows[0].reviewed, true);
  assert.equal(retry.rows[0].cut, 0);
  assert.deepEqual(retry.cuts, []);
  const combined = {
    ...update,
    id: 'review-change-0002',
    publishReview: true,
    reviewId: 'review-change-0002',
  };
  const reviewed = await sheets.sync(link, [], 'maker', [combined]);
  assert.equal(reviewed.rows[0].reviewed, false);
  assert.equal(reviewed.rows[0].notes, 'Newer comment in Sheets.');
  const uploaded = await sheets.upload(link, p);
  assert.equal(uploaded.rows[0].notes, 'Newer comment in Sheets.');
});

test('one repository workbook isolates assemblies, branches and configurations even with shared parts', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const wing = {
    ...project(),
    gitSource: {
      repository: 'Team/Plane',
      branch: 'flight/main',
      assembly: "Wing/Pilot's [Frame].SLDASM",
      configuration: 'Default',
    },
  };
  const first = await sheets.create(wing);
  assert.equal(fake.posts[0].properties.title, 'Team/Plane — Progress Tracker');
  assert.doesNotMatch(fake.sheets[0].properties.title, /Default/);
  assert.equal(fake.sheets[1].properties.hidden, true);
  await sheets.sync(first.link, [event('wing-event-00000001', 2)], 'user@example.org');
  for (const change of [
    { assembly: "Tail/Pilot's [Frame].SLDASM" },
    { branch: 'other' },
    { configuration: 'Light' },
  ]) {
    const other = { ...wing, gitSource: { ...wing.gitSource, ...change } };
    const next = await sheets.connect(first.link.url, other);
    assert.equal(next.rows[0].cut, 0);
    assert.equal(next.link.logSheetId === first.link.logSheetId, !change.branch);
    assert.equal(next.link.partSheetId === first.link.partSheetId, !change.branch);
    assert.notEqual(next.link.assemblyKey, first.link.assemblyKey);
    assert.equal((await sheets.connect(ID, other)).link.partSheetId, next.link.partSheetId);
  }
  fake.sheets[0].properties.title = 'Wing';
  assert.equal((await sheets.connect(ID, wing)).rows[0].cut, 2);
  assert.equal(fake.sheets.length, 4);
});
test('renames a tracker row without overwriting stock or replaying a stale label', async () => {
  const p = project(),
    fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const { link } = await sheets.connect(ID, p);
  const id = 'rename-change-0001';
  const update = {
    id,
    nameId: id,
    publishReview: false,
    allowCreate: false,
    part: { ...p.parts[0], name: 'HT Rib 04', material: 'Local only' },
  };
  const result = await sheets.sync(link, [], 'maker', [update]);
  assert.deepEqual(result.acknowledgedParts, [id]);
  assert.equal(result.rows[0].name, 'HT Rib 04');
  assert.equal(result.rows[0].material, 'Balsa');
  fake.parts()[1].values[MASTER.name] = cell('HT Rib 05');
  assert.equal((await sheets.sync(link, [], 'maker', [update])).rows[0].name, 'HT Rib 05');
  assert.equal((await sheets.upload(link, p)).rows[0].name, 'HT Rib 05');
});
test('older master upgrades M in place, keeps log and narrows only the app warning', async () => {
  const { countFormula, formula } = require('../electron/tracker-schema.cjs');
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const { link } = await sheets.connect(ID, project());
  await sheets.sync(link, [event('previous-count-0001')], 'operator');
  const part = fake.sheets[1];
  part.properties.gridProperties.columnCount = 20;
  part.protectedRanges = [
    {
      protectedRangeId: 5,
      warningOnly: true,
      description: 'Computed from the cutting log. Record completed pieces in CutPilot.',
      range: { sheetId: 1, startColumnIndex: 12, endColumnIndex: 14, startRowIndex: 1 },
    },
  ];
  for (const row of fake.parts()) row.values.length = 20;
  fake.parts()[1].values[MASTER.cut] = formula(countFormula('CutPilot cuts'));
  const log = structuredClone(fake.log());
  const result = await sheets.sync(link, [], '');
  assert.equal(result.rows[0].cut, 1);
  assert.equal(fake.parts()[1].values[MASTER.cut].userEnteredValue.numberValue, 1);
  assert.deepEqual(fake.log(), log);
  assert.equal(
    fake.posts.at(-1).requests.find((r) => r.updateProtectedRange).updateProtectedRange.protectedRange.range
      .startColumnIndex,
    13
  );
  assert.equal(fake.sheets.length, 3);
});
test('typed totals and app events merge, even after a lost response and concurrent retries', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const { link } = await sheets.connect(ID, project());
  const cells = fake.parts()[1].values;
  cells[MASTER.cut] = cell(4);
  fake.failAfterAppend = true;
  await assert.rejects(sheets.sync(link, [event('concurrent-000001')], 'pilot'), /Response lost/);
  const result = await sheets.sync(link, [event('concurrent-000001')], 'pilot');
  assert.equal(result.rows[0].cut, 5);
  assert.equal(result.cuts.length, 2);
  assert.equal(cells[MASTER.cut].userEnteredValue.numberValue, 5);
  for (const total of [2, 5, 2, 0]) {
    cells[MASTER.cut] = cell(total);
    await Promise.all([sheets.sync(link, [], ''), sheets.sync(link, [], '')]);
    assert.equal((await sheets.sync(link, [], '')).rows[0].cut, total);
  }
  assert.equal((await sheets.sync(link, [], '')).cuts.length, 6);
  for (const bad of [
    cell(-1),
    cell(1.5),
    cell(''),
    cell(100001),
    { userEnteredValue: { formulaValue: '=3' }, effectiveValue: { numberValue: 3 } },
  ]) {
    cells[MASTER.cut] = bad;
    await assert.rejects(sheets.sync(link, [], ''), /whole number/);
  }
});
test('team join, watch and publishing use the same formatted tab with an intact event log', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  p.gitSource = {
    repository: 'team/plane',
    branch: 'Prototype-1',
    assembly: 'Wings/Wing_Assembly.SLDASM',
    configuration: 'Default',
  };
  const original = await sheets.connect(ID, p);
  const cells = fake.sheets[1].data[0].rowData[5].values;
  p.teamBase = {};
  cells[BRANCH.cut] = cell(3);
  cells[BRANCH.notes] = cell('keep');
  const before = fake.posts.length;
  const preview = await sheets.report(ID, p, true);
  assert.equal(preview.rows[0].cut, 3);
  assert.equal(fake.posts.length, before);
  assert.equal((await sheets.report(ID, p, 'ensure')).url, original.link.url);
  const watch = await sheets.report(ID, p, 'watch');
  assert.equal(watch.rows[0].notes, 'keep');
  assert.equal(watch.rows[0].cut, 3);
  assert.equal(watch.rows[0].pdfUrl, undefined);
  assert.equal(watch.formatted, true);
  const published = await sheets.report(ID, p);
  assert.equal(published.url, original.link.url);
  const read = await sheets.report(ID, p, 'watch');
  assert.equal(read.publication, published.publication);
  assert.equal(read.rows[0].cut, 0);
  assert.equal(fake.sheets.length, 3);
  assert.equal(fake.sheets[2].data[0].rowData.length, 3);
  p.gitSource.branch = 'other';
  await sheets.report(ID, p, 'ensure');
  await sheets.report(ID, p, 'ensure');
  assert.equal(fake.sheets.length, 5);
  assert.equal(fake.sheets[4].properties.hidden, true);
});

const ca27 = (assembly) => ({
  ...project(),
  gitSource: {
    repository: 'RU-Airborne/Aerostructures_CA27',
    branch: 'Prototype-1',
    assembly,
    configuration: 'Default',
  },
  teamBase: {},
});

test('CA27 freezes only the Name column and gives each part its own date', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const wing = ca27('Wings/Wing_Assembly.SLDASM');
  wing.parts[0].cadFile = 'Wing_Ribs.SLDPRT';
  wing.parts.push({ ...wing.parts[0], name: 'Second rib', id: 'rib_02' });
  const { link } = await sheets.create(wing);
  const tab = fake.sheets[0],
    rows = tab.data[0].rowData;
  assert.equal(link.tabTitle, 'Prototype-1');
  assert.equal(tab.properties.gridProperties.frozenRowCount, 4);
  assert.equal(rows[0].values[0].userEnteredValue.stringValue, 'Progress Tracker');
  assert.match(rows[1].values[2].userEnteredValue.stringValue, /Required, Spare, Pieces cut/);
  assert.equal(rows[3].values[BRANCH.cut].note, undefined);
  assert.equal(rows[3].values[BRANCH.notes].userEnteredValue.stringValue, 'Comments');
  assert.equal(rows[3].values[0].userEnteredFormat.textFormat.fontFamily, 'EB Garamond');
  assert.equal(rows[4].values[0].userEnteredValue.stringValue, 'Wing Assembly');
  assert.equal(tab.properties.gridProperties.frozenColumnCount, 1);
  assert.match(rows[0].values[2].userEnteredValue.stringValue, /Use CutPilot/);
  assert.deepEqual(
    rows[3].values.slice(0, 16).map((c) => c.userEnteredValue.stringValue),
    [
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
    ]
  );
  assert.equal(rows[5].values[BRANCH.name].userEnteredValue.stringValue, 'Rib 1');
  assert.equal(rows[6].values[BRANCH.name].userEnteredValue.stringValue, 'Second rib');
  for (const i of [2, 3, 4]) assert.equal(rows[5].values[i].dataValidation.condition.type, 'ONE_OF_RANGE');
  for (const i of [5, 1]) assert.equal(rows[5].values[i].dataValidation.condition.type, 'BOOLEAN');
  const choices = rows[5].values.slice(BRANCH.choices, BRANCH.syncedMaterial);
  assert.deepEqual(
    choices.map((choice) => choice.userEnteredValue.formulaValue),
    [
      '=MIN(100000-D6,C6+1)',
      '=C6',
      '=MAX(1,C6-1)',
      '=MIN(100000-C6,D6+1)',
      '=D6',
      '=MAX(0,D6-1)',
      '=MIN(100000,E6+1)',
      '=E6',
      '=MAX(0,E6-1)',
    ]
  );
  assert.equal(
    rows[6].values[BRANCH.material].dataValidation.condition.values[0].userEnteredValue,
    '=$AK$1:$AK'
  );
  assert.equal(
    rows[5].values[BRANCH.status].userEnteredValue.formulaValue,
    '=INDIRECT("E"&ROW())=INDIRECT("C"&ROW())+INDIRECT("D"&ROW())'
  );
  assert.match(rows[5].values[BRANCH.key].userEnteredValue.formulaValue, /INDIRECT\("X"/);
  const merges = fake.posts[1].requests.filter((r) => r.mergeCells).map((r) => r.mergeCells.range);
  assert(merges.every((r) => r.startColumnIndex >= 1 || r.endColumnIndex <= 1));
  assert(!merges.some((r) => r.startRowIndex >= 5));
  for (const i of [5, 6]) assert(rows[i].values[BRANCH.added].userEnteredValue.numberValue > 0);
});

test('opening a repository discovers the correct branch and assembly without writing to Sheets', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const wing = ca27('Wings/Wing_Assembly.SLDASM'),
    tail = ca27('Horizontal Tail/Horizontal_Tail_Assembly.SLDASM');
  const first = await sheets.create(wing);
  const count = fake.posts.length;
  assert.deepEqual((await sheets.find(ID, wing.gitSource)).link, first.link);
  assert.equal(await sheets.find(ID, tail.gitSource), null);
  assert.equal(await sheets.find(ID, { ...wing.gitSource, branch: 'other' }), null);
  assert.equal(await sheets.find(ID, { ...wing.gitSource, repository: 'other/project' }), null);
  assert.equal(fake.posts.length, count);
});

test('Wing and Horizontal Tail share a branch while typed counts, edits, new revisions and publications stay independent', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request);
  const wing = ca27('Wings/Wing_Assembly.SLDASM'),
    tail = ca27('Horizontal Tail/Horizontal_Tail_Assembly.SLDASM');
  const a = await sheets.create(wing);
  await sheets.report(ID, tail, 'ensure');
  const b = await sheets.connect(ID, tail);
  const rows = fake.sheets[0].data[0].rowData;
  assert.equal(rows.length, 8);
  rows[5].values[BRANCH.cut] = cell(2);
  rows[7].values[BRANCH.cut] = cell(3);
  rows[7].values[BRANCH.reviewNotes] = cell('Review only');
  const edit = {
    id: 'tail-update-000001',
    commentId: 'tail-comment-00001',
    quantityId: 'tail-quantity-0001',
    allowCreate: false,
    publishReview: true,
    part: { ...tail.parts[0], quantity: 4, reviewed: false, notes: 'Tail only' },
  };
  const update = await sheets.sync(b.link, [event('tail-cut-0000000001')], 'tester', [edit]);
  assert.equal(update.rows[0].cut, 4);
  assert.equal(update.rows[0].quantity, 4);
  assert.equal(update.rows[0].reviewed, false);
  const checked = await sheets.sync(a.link, [], 'tester');
  assert.equal(checked.rows[0].cut, 2);
  assert.equal(checked.rows[0].notes, '');
  assert.equal(checked.rows[0].reviewed, true);
  await assert.rejects(sheets.upload(a.link, tail), /Relink/);
  const w = await sheets.report(ID, wing);
  const t = await sheets.report(ID, tail);
  assert.notEqual(w.publication, t.publication);
  assert.equal((await sheets.report(ID, wing, 'watch')).publication, w.publication);
  assert.equal((await sheets.report(ID, tail, 'watch')).publication, t.publication);
  assert.equal(rows[7].values[BRANCH.reviewNotes].userEnteredValue.stringValue, 'Review only');
  wing.parts[0].revision = 'B';
  await sheets.upload(a.link, wing);
  assert.equal((await sheets.connect(ID, wing)).rows.length, 2);
  assert.equal((await sheets.connect(ID, tail)).rows.length, 1);
  assert.equal(fake.sheets.length, 2);
});

test('branch sheet remembers the operator, converts inch edits and never credits a publisher', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = ca27('Wing.SLDASM');
  Object.assign(p.parts[0], { cut: 1, stockThickness: 3.175 });
  p.cutEvents = [
    { ...event('original-cut-0001'), by: 'member' },
    { ...event('other-cut-0000001'), revision: 'old', by: 'other' },
  ];
  const { link } = await sheets.create(p);
  const row = fake.sheets[0].data[0].rowData[5].values;
  assert.equal(row[BRANCH.baselineOperators].userEnteredValue.stringValue, '@member');
  assert.equal(row[BRANCH.thickness].userEnteredValue.numberValue, 0.125);
  row[BRANCH.thickness] = cell(0.25);
  const result = await sheets.sync(
    link,
    [{ ...event('another-cut-000001'), by: '@another' }, event('email-cut-0000001')],
    'a@example.org'
  );
  assert.equal(result.rows[0].stockThickness, 6.35);
  assert.deepEqual(
    result.cuts.map((e) => e.by),
    ['@another', 'a@example.org']
  );
  const edit = { id: 'review-update-0001', allowCreate: false, publishReview: true, part: p.parts[0] };
  await sheets.sync(link, [], '@reviewer', [edit]);
  assert.equal(row[BRANCH.thickness].userEnteredValue.numberValue, 0.125);
});
test('previous master sheets keep millimetres for reads, uploads and new rows', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = project();
  const { link } = await sheets.create(p);
  fake.parts()[0].values[MASTER.thickness] = cell('Thickness (mm)');
  fake.parts()[1].values[MASTER.thickness] = cell(3.175);
  assert.equal((await sheets.sync(link, [], '')).rows[0].stockThickness, 3.175);
  p.parts.push({ ...p.parts[0], id: 'other', stockThickness: 6.35 });
  await sheets.upload(link, p);
  assert.equal(fake.parts()[1].values[MASTER.thickness].userEnteredValue.numberValue, 3);
  assert.equal(fake.parts()[2].values[MASTER.thickness].userEnteredValue.numberValue, 6.35);
});

test('material choices cover both assemblies and a dropdown change clears readiness', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    wing = ca27('Wing.SLDASM'),
    tail = ca27('Tail.SLDASM');
  wing.materialChoices = ['Maple', 'maple'];
  Object.assign(wing.parts[0], { grain: 'parallel', grainAngle: 22.5 });
  const a = await sheets.create(wing);
  const b = await sheets.connect(ID, tail);
  const rows = fake.sheets[0].data[0].rowData,
    row = rows[5].values;
  assert.equal(row[BRANCH.grain].userEnteredValue.stringValue, 'Parallel');
  assert.equal(row[BRANCH.grainAngle].userEnteredValue.numberValue, 22.5);
  assert.equal(row[BRANCH.material].dataValidation.strict, true);
  assert.equal(rows[7].values[BRANCH.material].dataValidation.condition.type, 'ONE_OF_RANGE');
  assert.equal(rows[4].values[BRANCH.catalog].userEnteredValue.stringValue, 'Maple');
  const edit = {
    id: 'material-update-001',
    publishReview: true,
    allowCreate: false,
    part: { ...wing.parts[0], reviewed: false, material: 'Spruce', grain: 'perpendicular', grainAngle: -45 },
  };
  await sheets.sync(a.link, [], '@pilot', [edit]);
  assert.equal(row[BRANCH.grain].userEnteredValue.stringValue, 'Perpendicular');
  assert.equal(row[BRANCH.grainAngle].userEnteredValue.numberValue, -45);
  assert.equal(row[BRANCH.material].userEnteredValue.stringValue, 'Spruce');
  assert.equal(row[BRANCH.catalog].userEnteredValue.stringValue, 'Spruce');
  rows[7].values[BRANCH.material] = cell('Spruce');
  const changed = await sheets.sync(b.link, [], '');
  assert.equal(changed.rows[0].reviewed, false);
  assert.equal(changed.rows[0].material, 'Spruce');
  assert.equal(rows[7].values[BRANCH.reviewed].userEnteredValue.boolValue, false);
  const prior = fake.posts.length;
  await sheets.sync(b.link, [], '');
  assert.equal(fake.posts.length, prior);
});

test('checking Cut? fills the shortfall once, preserves extra cuts and restores both formulas', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = ca27('Wing.SLDASM');
  Object.assign(p.parts[0], { quantity: 3, spare: 2, cut: 1 });
  const { link } = await sheets.create(p);
  const row = fake.sheets[0].data[0].rowData[5].values;
  const formulas = () => [BRANCH.cut, BRANCH.status].map((c) => row[c].userEnteredValue.formulaValue);
  const original = formulas();
  assert.match(original[0], /ISFORMULA/);
  assert.equal(row[BRANCH.syncedCut].userEnteredValue.numberValue, 1);
  row[BRANCH.status] = cell(true);
  fake.failAfterAppend = true;
  await assert.rejects(sheets.sync(link, [], '@syncer'), /Response lost/);
  const completed = await sheets.sync(link, [], '@syncer');
  assert.equal(completed.rows[0].cut, 5);
  assert.deepEqual(
    completed.cuts.map((e) => [e.delta, e.by]),
    [[4, 'Google Sheets']]
  );
  assert.deepEqual(formulas(), original);
  assert.equal(row[BRANCH.syncedCut].userEnteredValue.numberValue, 5);
  row[BRANCH.status] = cell(false);
  assert.equal((await sheets.sync(link, [], '')).rows[0].cut, 5);
  assert.deepEqual(formulas(), original);
  row[BRANCH.cut] = cell(7);
  assert.equal((await sheets.sync(link, [], '')).rows[0].cut, 7);
  assert.deepEqual(formulas(), original);
  row[BRANCH.status] = cell(true);
  assert.equal((await sheets.sync(link, [], '')).rows[0].cut, 7);
  assert.deepEqual(formulas(), original);
  row[BRANCH.status] = { userEnteredValue: { formulaValue: '=TRUE' } };
  await assert.rejects(sheets.sync(link, [], ''), /computed tracker formula/);
});

test('a checked branch row upgrades a numeric count and supports later app cuts', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = ca27('Tail.SLDASM');
  p.parts[0].quantity = 4;
  const { link } = await sheets.create(p);
  const row = fake.sheets[0].data[0].rowData[5].values;
  row[BRANCH.cut] = cell(2);
  row[BRANCH.status] = cell(true);
  assert.equal((await sheets.sync(link, [], '')).rows[0].cut, 4);
  const result = await sheets.sync(link, [event('extra-after-check-001')], '@operator');
  assert.equal(result.rows[0].cut, 5);
  assert.equal(row[BRANCH.syncedCut].userEnteredValue.numberValue, 5);
  assert.match(row[BRANCH.cut].userEnteredValue.formulaValue, /ISFORMULA/);
  assert.deepEqual(
    result.cuts.map((e) => e.delta),
    [4, 1]
  );
});

test('branch grain uses a strict three-choice list and changing it clears readiness on sync', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = ca27('Wing.SLDASM');
  Object.assign(p.parts[0], { grain: 'parallel', grainAngle: 20, reviewed: true });
  const { link } = await sheets.create(p);
  const row = fake.sheets[0].data[0].rowData[5].values;
  const rule = row[BRANCH.grain].dataValidation;
  assert(rule.strict && rule.showCustomUi);
  assert.equal(rule.condition.type, 'ONE_OF_LIST');
  assert.deepEqual(
    rule.condition.values.map((c) => c.userEnteredValue),
    ['Parallel', 'Perpendicular', 'Free']
  );
  for (const label of ['Perpendicular', 'Free', 'Parallel']) {
    row[BRANCH.grain] = cell(label);
    const result = await sheets.sync(link, [], '');
    assert.equal(result.rows[0].grain, label.toLowerCase());
    assert.equal(result.rows[0].reviewed, false);
    assert.equal(row[BRANCH.reviewed].userEnteredValue.boolValue, false);
    assert.equal(row[BRANCH.syncedGrain].userEnteredValue.stringValue, label);
    assert.equal(row[BRANCH.grainAngle].userEnteredValue.numberValue, 20);
    assert.equal((await sheets.report(ID, p, 'watch')).rows[0].grain, label.toLowerCase());
  }
  for (const bad of ['', 'Diagonal']) {
    row[BRANCH.grain] = cell(bad);
    await assert.rejects(sheets.sync(link, [], ''), /Parallel, Perpendicular or Free/);
  }
});
test('adding the grain list to an existing tracker keeps its stock catalog and reviewed parts', async () => {
  const fake = new FakeSheets(),
    sheets = new GoogleSheets(fake.request),
    p = ca27('Tail.SLDASM');
  const { link } = await sheets.create(p);
  const tab = fake.sheets[0],
    rows = tab.data[0].rowData;
  tab.properties.gridProperties.columnCount = BRANCH.catalog + 1;
  for (const row of rows) row.values.length = Math.min(row.values.length, BRANCH.catalog + 1);
  const before = rows[0].values[BRANCH.catalog].userEnteredValue.stringValue;
  assert.equal((await sheets.sync(link, [], '')).rows[0].reviewed, true);
  assert.equal(tab.properties.gridProperties.columnCount, BRANCH.syncedGrain + 1);
  assert.equal(rows[0].values[BRANCH.catalog].userEnteredValue.stringValue, before);
  assert.equal(rows[5].values[BRANCH.syncedGrain].userEnteredValue.stringValue, 'Parallel');
  assert(
    fake.posts.at(-1).requests.some((r) => r.setDataValidation?.range.startColumnIndex === BRANCH.grain)
  );
});
