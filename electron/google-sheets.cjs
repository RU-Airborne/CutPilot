// Shared tracker contract. All Google calls are injected so the same code is tested offline.
const { createHash, randomUUID } = require('node:crypto');
const PARTS = 'CutPilot',
  LOG = 'CutPilot cuts';
const editAdvice = 'Edit directly in CutPilot whenever possible to avoid conflicts.';
const {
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
  columnName,
  countFormula,
  branchCutFormula,
} = require('./tracker-schema.cjs');
const { masterFormatRequests, formatMarker, wrappedRowRequests } = require('./tracker-format.cjs');
const {
  grainSetup,
  materialRequests,
  branchScope,
  branchHeader,
  branchRows,
  updated,
} = require('./branch-tracker.cjs');
const logKey = (link, key) => (link.assemblyKey ? link.assemblyKey + ':' + key : key);
const publicationKey = (link) => 'cutpilot.publication' + (link.assemblyKey ? '.' + link.assemblyKey : '');
const initialPartRows = BRANCH.headerRow + 2 + 1000; // header, assembly separator and room for 1,000 parts
const partGrid = (branch) => ({
  rowCount: initialPartRows,
  columnCount: branch ? BRANCH.syncedGrain + 1 : HEADERS.length,
});
const logGrid = { rowCount: 1000, columnCount: 8 };
const LOG_HEADERS = ['Event ID', 'Part key', 'Change', 'Recorded at', 'Recorded by'];
const AGGREGATE =
  '=IFERROR(QUERY(UNIQUE(A2:C),"select Col2, sum(Col3) where Col1 is not null group by Col2 label Col2 \'Part key\', sum(Col3) \'Pieces cut\'",0),"")';
function trackerTabs(project, sheets = []) {
  const source = project.gitSource;
  if (!source) return { parts: PARTS, log: LOG };
  const scope = branchScope(source),
    key = scope.branchKey;
  const label = source.branch
    .replace(/[\[\]:*?\/\\\x00-\x1f]/g, '-')
    .replace(/^'+/, '')
    .slice(0, 74);
  const taken = new Set(sheets.map((s) => s.properties.title.toLowerCase()));
  let parts = label.replace(/'+$/, '') || 'Branch';
  if (
    taken.has(parts.toLowerCase()) ||
    taken.has((parts + ' cuts').toLowerCase()) ||
    [PARTS, LOG].includes(parts)
  ) {
    parts += ' · ' + key.slice(0, 10);
  }
  return { scope, key, parts, log: parts + ' cuts' };
}
function spreadsheetId(input) {
  if (typeof input !== 'string') throw new Error('Paste a Google Sheets link.');
  let id = input.trim();
  if (id.startsWith('https://')) {
    const url = new URL(id);
    if (url.hostname !== 'docs.google.com' || url.username || url.password)
      throw new Error('Use a docs.google.com spreadsheet link.');
    id = url.pathname.match(/^\/spreadsheets\/d\/([\w-]+)(?:\/|$)/)?.[1] || '';
  }
  if (!/^[\w-]{20,150}$/.test(id)) throw new Error('Paste a valid Google Sheets link.');
  return id;
}
function operatorLabel(by) {
  if (typeof by !== 'string' || by.length > 254 || by === 'CutPilot') return '';
  if (/^[^@,\s]+@[^@,\s]+$/.test(by)) return by;
  return /^@?[a-z\d][a-z\d-]{0,38}$/i.test(by) ? '@' + by.replace(/^@/, '') : '';
}
function checkedEvent(e) {
  if (
    !e ||
    typeof e.id !== 'string' ||
    !/^[\w-]{16,128}$/.test(e.id) ||
    typeof e.partId !== 'string' ||
    typeof e.revision !== 'string' ||
    !Number.isInteger(e.delta) ||
    e.delta === 0 ||
    Math.abs(e.delta) > 100000 ||
    !Number.isFinite(Date.parse(e.at))
  )
    throw new Error('Invalid cutting update.');
  return e;
}
const oldWarning = 'Computed from the cutting log. Record completed pieces in CutPilot.';
const countNote =
  'Enter the new total in Pieces cut (M), from 0 to 100000. Cut Status and Remaining recalculate automatically. Date Cut updates on sync. Leave formulas, IDs and headers intact.';
function writeCell(sheetId, rowIndex, columnIndex, v, asFormula = false) {
  return {
    updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      rows: [{ values: [asFormula ? formula(v) : cell(v)] }],
      fields: 'userEnteredValue',
    },
  };
}
function initialRequests(
  parts,
  partId,
  logId,
  logTitle = LOG,
  layout = MASTER,
  marker,
  scope,
  library = [],
  tabIndex = 0
) {
  const logRequests = [
    {
      updateCells: {
        start: { sheetId: logId, rowIndex: 0, columnIndex: 0 },
        rows: [{ values: LOG_HEADERS.map(cell) }],
        fields: 'userEnteredValue',
      },
    },
    {
      updateCells: {
        start: { sheetId: logId, rowIndex: 0, columnIndex: 6 },
        rows: [{ values: [formula(AGGREGATE)] }],
        fields: 'userEnteredValue',
      },
    },
    {
      updateSheetProperties: {
        properties: { sheetId: logId, gridProperties: { frozenRowCount: 1 } },
        fields: 'gridProperties.frozenRowCount',
      },
    },
    {
      repeatCell: {
        range: { sheetId: logId, startRowIndex: 0, endRowIndex: 1 },
        cell: { userEnteredFormat: { textFormat: { bold: true } } },
        fields: 'userEnteredFormat.textFormat.bold',
      },
    },
    {
      autoResizeDimensions: {
        dimensions: { sheetId: logId, dimension: 'COLUMNS', startIndex: 0, endIndex: 5 },
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId: logId, dimension: 'COLUMNS', startIndex: 6, endIndex: 8 },
        properties: { hiddenByUser: true },
        fields: 'hiddenByUser',
      },
    },
  ];
  if (layout === BRANCH)
    return [
      ...logRequests,
      ...branchHeader(partId, tabIndex),
      ...materialRequests(partId, [], [...library, ...parts.map((p) => p.material)]),
      ...branchRows(
        { ...scope, partSheetId: partId },
        parts,
        logTitle,
        BRANCH.headerRow + 1,
        initialPartRows
      ),
    ];
  const rows = [{ values: layout.headers.map(cell) }, ...parts.map((p) => partRow(p, logTitle, layout))];
  const visible = layout === MASTER ? 15 : 11;
  const legacyValidation = {
    setDataValidation: {
      range: {
        sheetId: partId,
        startRowIndex: 1,
        startColumnIndex: layout.reviewed,
        endColumnIndex: layout.reviewed + 1,
      },
      rule: { condition: { type: 'BOOLEAN' }, strict: true, showCustomUi: true },
    },
  };
  return [
    {
      updateCells: {
        start: { sheetId: partId, rowIndex: 0, columnIndex: 0 },
        rows,
        fields: 'userEnteredValue,userEnteredFormat.textFormat.link',
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: partId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: visible,
        },
        cell: {
          note:
            layout === MASTER
              ? countNote
              : editAdvice +
                '\nEdit only comments, materials and input numbers. Changing labels, headers, IDs or formulas can break sync. Record cuts in CutPilot.',
        },
        fields: 'note',
      },
    },
    ...logRequests,
    ...(layout === LEGACY ? [legacyValidation] : masterFormatRequests(partId, marker)),
    {
      updateDimensionProperties: {
        range: { sheetId: partId, dimension: 'COLUMNS', startIndex: 0, endIndex: visible },
        properties: { hiddenByUser: false },
        fields: 'hiddenByUser',
      },
    },
    {
      updateDimensionProperties: {
        range: {
          sheetId: partId,
          dimension: 'COLUMNS',
          startIndex: visible,
          endIndex: layout.headers.length,
        },
        properties: { hiddenByUser: true },
        fields: 'hiddenByUser',
      },
    },
    {
      addProtectedRange: {
        protectedRange: {
          range: {
            sheetId: partId,
            startRowIndex: 1,
            startColumnIndex: layout === MASTER ? layout.remaining : layout.cut,
            endColumnIndex: layout.remaining + 1,
          },
          description: layout === MASTER ? 'Remaining is calculated automatically.' : oldWarning,
          warningOnly: true,
        },
      },
    },
  ];
}
function rowsOf(sheet) {
  return sheet?.data?.[0]?.rowData || [];
}
function assertHeaders(rows, headers, label) {
  if (!headers.every((h, i) => value(rows[0]?.values?.[i]) === h))
    throw new Error(
      `${label} has different columns. Use a new spreadsheet or restore the CutPilot header row.`
    );
}
function parseSnapshot(meta, grid, ids) {
  const partSheet = grid.sheets.find((s) => s.properties.sheetId === ids.partSheetId);
  const logSheet = grid.sheets.find((s) => s.properties.sheetId === ids.logSheetId);
  const raw = rowsOf(partSheet),
    log = rowsOf(logSheet),
    layout = detectLayout(raw);
  const branch = layout === BRANCH;
  const inches = branch || (layout === MASTER && value(raw[0].values[MASTER.thickness]) === 'Thickness (in)');
  if (branch !== !!ids.assemblyKey) throw new Error('Relink this project to its branch tracker.');
  const prefix = branch ? ids.assemblyKey + ':' : '';
  assertHeaders(log, LOG_HEADERS, 'The cut log');
  if (log[0]?.values?.[6]?.userEnteredValue?.formulaValue !== AGGREGATE)
    throw new Error('The cutting log total formula was changed. Restore it before syncing.');
  const events = new Map(),
    totals = new Map(),
    lastCuts = new Map(),
    lastEvent = new Map();
  for (const r of log.slice(1)) {
    const [id, storedKey, delta] = [0, 1, 2].map((i) => value(r.values?.[i]));
    if (branch && !String(storedKey).startsWith(prefix)) continue;
    const key = branch ? storedKey.slice(prefix.length) : storedKey;
    if (!id && !key && delta === '') continue;
    if (
      typeof id !== 'string' ||
      !id ||
      typeof key !== 'string' ||
      !key ||
      !Number.isInteger(delta) ||
      Math.abs(delta) > 100000
    )
      throw new Error('The cutting log contains an invalid event.');
    const existing = events.get(id);
    if (existing) {
      if (existing.key !== key || existing.delta !== delta)
        throw new Error('A cutting event ID has conflicting values.');
      continue;
    }
    const at = String(value(r.values?.[3]));
    events.set(id, { key, delta, at, by: String(value(r.values?.[4])) });
    if (delta) lastEvent.set(key, id);
    totals.set(key, (totals.get(key) || 0) + delta);
    if (delta > 0 && Number.isFinite(Date.parse(at)) && at > (lastCuts.get(key) || '')) lastCuts.set(key, at);
  }
  const rows = [],
    keys = new Set(),
    oldDisplayRows = [];
  const editable =
    branch || (layout === MASTER && value(raw[0].values[MASTER.syncedCut]) === HEADERS[MASTER.syncedCut]);
  if (
    layout === MASTER &&
    !editable &&
    raw.some((r) => {
      const c = r?.values?.[MASTER.syncedCut];
      return value(c) !== '' || c?.userEnteredValue?.formulaValue;
    })
  )
    throw new Error('Column U contains other data. Move it to a free column before enabling Pieces cut.');
  const catalog = branch ? raw.map((r) => value(r?.values?.[BRANCH.catalog])).filter(Boolean) : [];
  const branchEdits = branch
    ? grainSetup(ids.partSheetId, raw, partSheet.properties.gridProperties.columnCount)
    : [];
  const installingGrain = branchEdits.length > 0;
  const counts = [];
  const oldDisplay = displayFormulas(logSheet.properties.title, true);
  let nextRow = (layout.headerRow ?? 0) + 1,
    lastScope = '';
  for (let i = nextRow; i < raw.length; i++) {
    const values = raw[i]?.values || [],
      get = (key) => value(values[layout[key]]);
    const id = get('id');
    if (branch && values.slice(0, BRANCH.catalog).some((c) => c?.userEnteredValue || value(c) !== '')) {
      nextRow = i + 1;
      lastScope = get('scope');
    }
    if (!id) continue;
    if (branch) {
      if (!get('scope')) throw new Error('An assembly key is missing. Restore it before syncing.');
      if (get('scope') !== ids.assemblyKey) continue;
    }
    const name = String(get('name')),
      revision = String(get('revision') || ''),
      rawThickness = get('thickness'),
      thickness =
        inches && typeof rawThickness === 'number' ? Number((rawThickness * 25.4).toFixed(9)) : rawThickness;
    if (thickness !== '' && !validThickness(thickness))
      throw new Error(`${name}: sheet thickness must be a positive number in ${inches ? 'inches' : 'mm'}.`);
    const key = sheetKey(id, revision);
    if (keys.has(key)) throw new Error('Duplicate part and revision in the linked sheet.');
    keys.add(key);
    const startingCut = Number(get('baseline')),
      startingKey = String(get('baselineKey')).replace(prefix, ''),
      startingDate = String(get('baselineDate'));
    if (!Number.isInteger(startingCut) || startingCut < 0 || startingCut > 100000)
      throw new Error('Invalid starting cut count.');
    const baseline = startingKey === key ? startingCut : 0;
    const logged = baseline + (totals.get(key) || 0);
    const quantity = get('required'),
      spare = layout.spare === undefined ? 0 : get('spare');
    const toggle = branch ? values[BRANCH.status]?.userEnteredValue?.boolValue : undefined;
    let cut = logged;
    if (layout !== LEGACY) {
      const entry = values[layout.cut]?.userEnteredValue;
      const oldFormula = !editable && entry?.formulaValue === countFormula(logSheet.properties.title);
      const synced = editable ? values[layout.syncedCut]?.userEnteredValue?.numberValue : logged;
      const automatic = branch && entry?.formulaValue === branchCutFormula;
      const displayed = automatic ? synced : oldFormula ? logged : entry?.numberValue;
      if (![displayed, synced, logged].every((n) => Number.isInteger(n) && n >= 0 && n <= 100000))
        throw new Error(name + ': enter a whole number from 0 to 100000 in Pieces cut.');
      // The displayed and synced totals move together on app writes. Only their difference is a new sheet edit.
      cut = logged + displayed - synced;
      // A checkbox click replaces its formula. Record only the shortfall and restore
      // both input formulas atomically with the synced total and cut-log adjustment.
      if (toggle === true) cut = Math.max(cut, quantity + spare);
      if (branch && !automatic)
        branchEdits.push(writeCell(ids.partSheetId, i, BRANCH.cut, branchCutFormula, true));
      counts.push({ i, key, logged, displayed, synced, cut, oldFormula, prior: lastEvent.get(key) });
    }
    const p = { id, name, revision, quantity, spare, cut };
    checkedPart(p);
    const expected = partRow(p, logSheet.properties.title, layout, ids.assemblyKey);
    let oldStyle = false;
    for (const field of ['cut', 'remaining', 'key', 'status', 'date', 'operator']) {
      const c = layout[field];
      if (c === undefined || (field === 'cut' && layout !== LEGACY)) continue;
      if (field === 'status' && typeof toggle === 'boolean') {
        branchEdits.push(
          writeCell(ids.partSheetId, i, c, expected.values[c].userEnteredValue.formulaValue, true)
        );
        continue;
      }
      const actual = values[c]?.userEnteredValue?.formulaValue;
      if (actual === expected.values[c].userEnteredValue.formulaValue) continue;
      if (!branch && (field === 'status' || field === 'date') && actual === oldDisplay[field]) {
        oldStyle = true;
        continue;
      }
      throw new Error(name + ': a computed tracker formula was changed. Restore the formula before syncing.');
    }
    if (oldStyle) oldDisplayRows.push(i);
    const grain = branch ? get('grain') : undefined;
    if (branch && !grainDirections.includes(grain))
      throw new Error(name + ': choose Parallel, Perpendicular or Free for Grain Direction.');
    const grainChanged = branch && !installingGrain && grain !== get('syncedGrain');
    if (grainChanged) branchEdits.push(writeCell(ids.partSheetId, i, BRANCH.syncedGrain, grain));
    const materialChanged = branch && get('syncedMaterial') !== get('material');
    if (materialChanged) {
      if (get('material') && !catalog.includes(get('material')))
        throw new Error(name + ': choose a material from the dropdown or add it in CutPilot.');
      branchEdits.push(writeCell(ids.partSheetId, i, BRANCH.syncedMaterial, get('material')));
    }
    if (materialChanged || grainChanged)
      branchEdits.push(writeCell(ids.partSheetId, i, BRANCH.reviewed, false));
    rows.push({
      ...(branch ? { grain: grain.toLowerCase(), grainLabel: grain, grainAngle: get('grainAngle') } : {}),
      partId: id,
      name,
      revision,
      material: String(get('material')),
      quantity,
      cut,
      ...(!branch
        ? {
            pdfUrl: String(
              values[layout.pdf]?.hyperlink ||
                values[layout.pdf]?.userEnteredFormat?.textFormat?.link?.uri ||
                get('pdf')
            ),
          }
        : {}),
      reviewed:
        layout !== MASTER
          ? !materialChanged && !grainChanged && get('reviewed') === true
          : get('reviewed') === 'Ready',
      notes: String(get('notes')),
      ...(layout !== LEGACY
        ? {
            spare,
            subsystem: String(get('subsystem')),
            cadFile: String(get('cadFile')),
            cadUrl: String(
              values[layout.cadFile]?.hyperlink ||
                values[layout.cadFile]?.userEnteredFormat?.textFormat?.link?.uri ||
                ''
            ),
          }
        : {}),
      cutDate: cut > 0 ? lastCuts.get(key)?.slice(0, 10) || (startingKey === key ? startingDate : '') : '',
      rowIndex: i,
      startingCut,
      startingKey,
      startingDate,
      ...(validThickness(thickness) ? { stockThickness: thickness } : {}),
    });
  }
  const link = {
    spreadsheetId: meta.spreadsheetId,
    title: meta.properties.title,
    tabTitle: partSheet.properties.title,
    url: `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit#gid=${ids.partSheetId}`,
    ...ids,
    keys: [...keys],
  };
  const hasExtraColumns =
    layout === LEGACY &&
    raw.some((r) =>
      (r?.values || [])
        .slice(LEGACY_HEADERS.length)
        .some((c) => value(c) !== '' || c?.userEnteredValue?.formulaValue)
    );
  const hasUntrackedRows = raw
    .slice(1)
    .some(
      (r) =>
        !value(r?.values?.[layout.id]) &&
        (r?.values || []).some((c) => value(c) !== '' || c?.userEnteredValue?.formulaValue)
    );
  const metadataIds = new Set(
    (meta.sheets || []).flatMap((sheet) => (sheet.developerMetadata || []).map((item) => item.metadataId))
  );
  const partMeta = meta.sheets.find((s) => s.properties.sheetId === ids.partSheetId);
  const marker = formatMarker(partMeta);
  const rowSizes =
    layout === MASTER ? wrappedRowRequests(ids.partSheetId, rows, partSheet.data[0]?.rowMetadata) : [];
  return {
    link,
    rows,
    events,
    layout,
    metadataIds,
    catalog,
    branchEdits,
    inches,
    nextRow,
    lastScope,
    capacity: partSheet.properties.gridProperties.rowCount,
    counts,
    editable,
    protections: partMeta.protectedRanges || [],
    publication: partMeta.developerMetadata?.find((m) => m.metadataKey === publicationKey(link)),
    oldDisplayRows,
    marker,
    rowSizes,
    hasExtraColumns,
    hasUntrackedRows,
    partColumnCount: partSheet.properties.gridProperties.columnCount,
    logTitle: logSheet.properties.title,
    syncedAt: new Date().toISOString(),
  };
}
function countRequests(snapshot, published) {
  const sheetId = snapshot.link.partSheetId,
    requests = [],
    adjustments = [];
  if (!snapshot.editable) {
    if (snapshot.partColumnCount < HEADERS.length)
      requests.push({
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { columnCount: HEADERS.length } },
          fields: 'gridProperties.columnCount',
        },
      });
    requests.push(
      writeCell(sheetId, 0, MASTER.syncedCut, HEADERS[MASTER.syncedCut]),
      {
        updateDimensionProperties: {
          range: { sheetId, dimension: 'COLUMNS', startIndex: MASTER.syncedCut, endIndex: HEADERS.length },
          properties: { hiddenByUser: true },
          fields: 'hiddenByUser',
        },
      },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1, endColumnIndex: 15 },
          cell: { note: countNote },
          fields: 'note',
        },
      }
    );
    for (const { range, warningOnly, description, protectedRangeId } of snapshot.protections) {
      if (
        warningOnly &&
        description === oldWarning &&
        range?.startColumnIndex === MASTER.cut &&
        range.endColumnIndex === MASTER.remaining + 1
      )
        requests.push({
          updateProtectedRange: {
            protectedRange: {
              protectedRangeId,
              range: { ...range, startColumnIndex: MASTER.remaining },
              description: 'Remaining is calculated automatically.',
            },
            fields: 'range,description',
          },
        });
    }
  }
  for (const { i, key, logged, displayed, synced, cut, oldFormula, prior } of snapshot.counts) {
    const target = published?.get(key) ?? cut;
    if (target !== logged) {
      // A retry or simultaneous reader of the same change must use the same ID.
      const id =
        'sheet-' +
        createHash('sha256')
          .update(JSON.stringify([sheetId, logKey(snapshot.link, key), prior, logged, target]))
          .digest('hex');
      adjustments.push({
        values: [
          id,
          logKey(snapshot.link, key),
          target - logged,
          snapshot.syncedAt,
          published?.has(key) ? 'CutPilot' : 'Google Sheets',
        ].map(cell),
      });
    }
    if (snapshot.layout !== BRANCH && (oldFormula || displayed !== target))
      requests.push(writeCell(sheetId, i, snapshot.layout.cut, target));
    if (!snapshot.editable || synced !== target)
      requests.push(writeCell(sheetId, i, snapshot.layout.syncedCut, target));
  }
  if (adjustments.length)
    requests.push({
      appendCells: { sheetId: snapshot.link.logSheetId, rows: adjustments, fields: 'userEnteredValue' },
    });
  return requests;
}
function upgradeFormat(snapshot, published) {
  if (snapshot.layout === BRANCH) return [...snapshot.branchEdits, ...countRequests(snapshot, published)];
  if (snapshot.layout !== MASTER) return [];
  const sheetId = snapshot.link.partSheetId;
  const requests = [...countRequests(snapshot, published), ...masterFormatRequests(sheetId, snapshot.marker)];
  const { status, date } = displayFormulas(snapshot.logTitle);
  for (const rowIndex of snapshot.oldDisplayRows) {
    requests.push({
      updateCells: {
        start: { sheetId, rowIndex, columnIndex: MASTER.status },
        rows: [{ values: [formula(status), formula(date)] }],
        fields: 'userEnteredValue',
      },
    });
  }
  return requests.concat(snapshot.rowSizes);
}
// Claim each new revision in the same atomic batch as the append. Two workstations
// publishing the same new part concurrently cannot create duplicate tracking rows.
function appendPartRows(snapshot, parts, library = []) {
  const { link, layout, logTitle, metadataIds } = snapshot;
  if (layout === BRANCH) {
    const choices = materialRequests(link.partSheetId, snapshot.catalog, [
      ...library,
      ...parts.map((p) => p.material),
    ]);
    if (!parts.length) return choices;
    return [
      ...choices,
      ...branchRows(
        link,
        parts,
        logTitle,
        snapshot.nextRow,
        snapshot.capacity,
        snapshot.lastScope === link.assemblyKey
      ),
    ];
  }
  if (!parts.length) return [];
  const requests = parts.map((part) => {
    const key = sheetKey(part.id, part.revision);
    let id =
      createHash('sha256')
        .update(link.partSheetId + '@' + key)
        .digest()
        .readUInt32BE() >>> 1;
    while (!id || metadataIds.has(id)) id = (id + 1) % 0x80000000;
    metadataIds.add(id);
    return {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataId: id,
          metadataKey: 'cutpilot.part',
          metadataValue: key,
          location: { sheetId: link.partSheetId },
          visibility: 'DOCUMENT',
        },
      },
    };
  });
  requests.push({
    appendCells: {
      sheetId: link.partSheetId,
      rows: parts.map((p) => partRow(p, logTitle, layout, undefined, snapshot.inches)),
      fields: 'userEnteredValue,userEnteredFormat.textFormat.link',
    },
  });
  return requests;
}

function planPartUpdates(snapshot, updates, operator, library = []) {
  if (!Array.isArray(updates) || updates.length > 10000) throw new Error('Invalid pending part updates.');
  const rows = new Map(snapshot.rows.map((row) => [sheetKey(row.partId, row.revision), row]));
  const requests = [],
    newParts = [],
    receipts = [],
    seen = new Set(),
    ids = new Set();
  const { link, layout } = snapshot;
  for (const update of updates) {
    if (
      !update ||
      typeof update.id !== 'string' ||
      !/^[\w-]{16,128}$/.test(update.id) ||
      typeof update.publishReview !== 'boolean' ||
      typeof update.allowCreate !== 'boolean'
    )
      throw new Error('Invalid part update.');
    if (
      ![update.reviewId, update.commentId, update.nameId, update.quantityId].every(
        (id) => id === undefined || (typeof id === 'string' && /^[\w-]{16,128}$/.test(id))
      ) ||
      (update.commentId !== undefined && typeof update.part?.notes !== 'string')
    )
      throw new Error('Invalid tracker edit.');
    const part = checkedPart(update.part),
      key = sheetKey(part.id, part.revision),
      row = rows.get(key);
    if (
      typeof part.reviewed !== 'boolean' ||
      typeof part.material !== 'string' ||
      seen.has(key) ||
      ids.has(update.id)
    )
      throw new Error('Invalid or duplicate part update.');
    seen.add(key);
    ids.add(update.id);
    if (!row) {
      if (!update.allowCreate || [...snapshot.events.values()].some((e) => e.key === key))
        throw new Error(
          'A pending update refers to a missing tracker row. Restore that revision before syncing.'
        );
      newParts.push(part);
    }
    // Keep field receipts independent when edits overlap in flight.
    function publish(receiptId, fields) {
      const prior = snapshot.events.get(receiptId);
      if (prior) {
        if (prior.key !== key || prior.delta !== 0)
          throw new Error('A tracker update conflicts with an existing event.');
        return;
      }
      if (row) {
        for (const [field, next, current] of fields) {
          if (field === 'required' && next + (row.spare ?? 0) > 100000)
            throw new Error(part.name + ' exceeds 100,000 pieces including spares in Sheets.');
          if (next !== current) requests.push(writeCell(link.partSheetId, row.rowIndex, layout[field], next));
        }
      }
      receipts.push({
        values: [receiptId, logKey(link, key), 0, new Date().toISOString(), operator].map(cell),
      });
    }
    if (update.publishReview) {
      const readiness = (reviewed) => (layout !== MASTER ? reviewed : reviewed ? 'Ready' : 'Not Ready');
      publish('review-' + (update.reviewId ?? update.id), [
        ['reviewed', readiness(part.reviewed), readiness(row?.reviewed)],
        ['material', part.material, row?.material],
        ...(layout === BRANCH
          ? [
              ['syncedMaterial', part.material, row?.material],
              ...(part.grain
                ? [
                    ['grain', grainLabel(part), row?.grainLabel],
                    ['syncedGrain', grainLabel(part), row?.grainLabel],
                    ['grainAngle', part.grainAngle, row?.grainAngle],
                  ]
                : []),
            ]
          : []),
        ['thickness', sheetThickness(part, snapshot.inches), sheetThickness(row ?? {}, snapshot.inches)],
      ]);
    }
    if (update.quantityId)
      publish('quantity-' + update.quantityId, [['required', part.quantity, row?.quantity]]);
    if (update.nameId) publish('name-' + update.nameId, [['name', part.name, row?.name]]);
    if (update.commentId) publish('comment-' + update.commentId, [['notes', part.notes, row?.notes]]);
  }
  requests.unshift(
    ...appendPartRows(snapshot, newParts, [...library, ...updates.map((u) => u.part.material)])
  );
  return { requests, receipts, newKeys: new Set(newParts.map((p) => sheetKey(p.id, p.revision))) };
}

function publicationRequest(sheetId, marker, publication, metadataKey = 'cutpilot.publication') {
  return marker
    ? {
        updateDeveloperMetadata: {
          dataFilters: [{ developerMetadataLookup: { metadataId: marker.metadataId } }],
          developerMetadata: { metadataValue: publication },
          fields: 'metadataValue',
        },
      }
    : {
        createDeveloperMetadata: {
          developerMetadata: {
            metadataId:
              createHash('sha256')
                .update(metadataKey + '@' + sheetId)
                .digest()
                .readUInt32BE() >>> 1 || 1,
            metadataKey,
            metadataValue: publication,
            location: { sheetId },
            visibility: 'DOCUMENT',
          },
        },
      };
}
class GoogleSheets {
  constructor(request) {
    this.request = request;
  }
  async metadata(id) {
    return this.request(
      `/spreadsheets/${spreadsheetId(id)}?fields=spreadsheetId,properties(title),sheets(properties,protectedRanges(protectedRangeId,range,description,warningOnly),developerMetadata(metadataId,metadataKey,metadataValue))`
    );
  }
  async read(link, metadata) {
    const meta = metadata ?? (await this.metadata(link.spreadsheetId));
    const part = meta.sheets.find((s) => s.properties.sheetId === link.partSheetId)?.properties;
    const log = meta.sheets.find((s) => s.properties.sheetId === link.logSheetId)?.properties;
    if (!part || !log) throw new Error('A linked tracker tab is missing. Relink the spreadsheet.');
    if (
      part.gridProperties.rowCount > MAX_TRACKER_ROWS ||
      part.gridProperties.columnCount > 200 ||
      log.gridProperties.rowCount > 50001
    )
      throw new Error('This tracker exceeds the supported size. Start a new tracker for the next batch.');
    const params = new URLSearchParams({
      includeGridData: 'true',
      fields:
        'sheets(properties,data(rowMetadata(pixelSize),rowData(values(userEnteredValue,effectiveValue,hyperlink,userEnteredFormat(textFormat(link))))))',
    });
    params.append(
      'ranges',
      `${quoted(part.title)}!A1:${columnName(part.gridProperties.columnCount)}${part.gridProperties.rowCount}`
    );
    params.append('ranges', `${quoted(log.title)}!A1:H${log.gridProperties.rowCount}`);
    const grid = await this.request(`/spreadsheets/${meta.spreadsheetId}?${params}`);
    const { branchKey, assemblyKey, assemblyTitle } = link;
    if (assemblyKey) {
      for (const [role, sheet] of [
        ['parts', part],
        ['log', log],
      ]) {
        const metadata = meta.sheets.find((s) => s.properties.sheetId === sheet.sheetId).developerMetadata;
        if (!metadata?.some((m) => m.metadataKey === 'cutpilot.' + role && m.metadataValue === branchKey))
          throw new Error('The tracker branch changed. Relink this assembly.');
      }
    }
    return parseSnapshot(meta, grid, {
      partSheetId: part.sheetId,
      logSheetId: log.sheetId,
      ...(assemblyKey ? { branchKey, assemblyKey, assemblyTitle } : {}),
    });
  }
  async readAfterWrite(link) {
    // Appends are concurrent. Size the actual rows returned by Sheets.
    const snapshot = await this.read(link);
    const requests = [...snapshot.rowSizes];
    // Reflect concurrent appends without overwriting a new, unprocessed sheet edit.
    for (const { i, displayed, synced, logged } of snapshot.counts) {
      if (displayed === synced && displayed !== logged) {
        if (snapshot.layout !== BRANCH)
          requests.push(writeCell(link.partSheetId, i, snapshot.layout.cut, logged));
        requests.push(writeCell(link.partSheetId, i, snapshot.layout.syncedCut, logged));
      }
    }
    if (requests.length)
      await this.request(`/spreadsheets/${link.spreadsheetId}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      });
    return snapshot;
  }
  publicSnapshot(snapshot, acknowledged = [], acknowledgedParts = []) {
    const rows = snapshot.rows.map(
      ({ rowIndex, startingCut, startingKey, startingDate, grainLabel, grainAngle, ...row }) => row
    );
    const parts = new Map(rows.map((row) => [sheetKey(row.partId, row.revision), row]));
    const cuts = [];
    for (const [id, event] of snapshot.events) {
      const row = parts.get(event.key);
      if (row && event.delta && Number.isFinite(Date.parse(event.at)))
        cuts.push({
          id,
          partId: row.partId,
          revision: row.revision,
          name: row.name,
          material: row.material,
          by: event.by,
          delta: event.delta,
          at: event.at,
        });
    }
    return { link: snapshot.link, rows, acknowledged, acknowledgedParts, cuts, syncedAt: snapshot.syncedAt };
  }
  parts(project) {
    const parts = project.parts.filter((p) => p.included).map(checkedPart);
    if (!parts.length || parts.length > 1000) throw new Error('Upload between 1 and 1,000 included parts.');
    if (!project.gitSource || !project.cutEvents?.length) return parts;
    const operators = new Map();
    for (const e of project.cutEvents) {
      const name = operatorLabel(e.by);
      if (e.delta <= 0 || !name) continue;
      const key = sheetKey(e.partId, e.revision);
      if (!operators.has(key)) operators.set(key, new Set());
      operators.get(key).add(name);
    }
    return parts.map((p) => ({
      ...p,
      operators: p.cut ? [...(operators.get(sheetKey(p.id, p.revision)) || [])].join(', ') : '',
    }));
  }
  async create(project) {
    this.parts(project);
    const { parts, log } = trackerTabs(project);
    const title = project.gitSource?.repository || project.name;
    const meta = await this.request('/spreadsheets', {
      method: 'POST',
      body: {
        properties: {
          title: `${title} — ${project.gitSource ? 'Progress Tracker' : 'CutPilot'}`,
          locale: 'en_CA',
        },
        sheets: [
          {
            properties: {
              sheetId: 1,
              title: parts,
              gridProperties: partGrid(project.gitSource),
            },
          },
          {
            properties: {
              sheetId: 2,
              title: log,
              hidden: !!project.gitSource,
              gridProperties: logGrid,
            },
          },
        ],
      },
    });
    try {
      return await this.connect(meta.spreadsheetId, project, true);
    } catch (e) {
      throw new Error(
        `${e.message} The spreadsheet was created: https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit. Link it to retry.`
      );
    }
  }
  findTabs(meta, tabs, created = false) {
    const findTab = (role) => {
      const marked = tabs.key
        ? meta.sheets.filter((s) =>
            s.developerMetadata?.some(
              (m) => m.metadataKey === 'cutpilot.' + role && m.metadataValue === tabs.key
            )
          )
        : [];
      if (marked.length > 1)
        throw new Error('Duplicate branch tabs. Remove the duplicate copy before linking.');
      if (tabs.key && !created) return marked[0]?.properties;
      return meta.sheets.find((s) => s.properties.title === tabs[role])?.properties;
    };
    const part = findTab('parts'),
      log = findTab('log');
    if (!!part !== !!log)
      throw new Error('Only one CutPilot tab exists. Rename the old tab or choose another spreadsheet.');
    return { part, log };
  }
  // Opening a repository may discover an existing tracker, but never creates tabs
  // or uploads local CAD data. Only an explicit link can add an assembly.
  async find(input, source) {
    const id = spreadsheetId(input);
    const tabs = trackerTabs({ gitSource: source });
    if (!tabs.key) throw new Error('Choose a repository first.');
    const meta = await this.metadata(id);
    const { part, log } = this.findTabs(meta, tabs);
    if (!part) return null;
    const snapshot = await this.read(
      {
        spreadsheetId: id,
        partSheetId: part.sheetId,
        logSheetId: log.sheetId,
        ...tabs.scope,
      },
      meta
    );
    return snapshot.rows.length ? this.publicSnapshot(snapshot) : null;
  }
  async connect(input, project, created = false) {
    const id = spreadsheetId(input),
      parts = this.parts(project),
      meta = await this.metadata(id);
    const tabs = trackerTabs(project, created ? [] : meta.sheets);
    let { part, log } = this.findTabs(meta, tabs, created);
    const requests = [];
    if (!part) {
      const next = Math.max(...meta.sheets.map((s) => s.properties.sheetId), 0) + 1;
      part = { sheetId: next, title: tabs.parts };
      log = { sheetId: next + 1, title: tabs.log, hidden: !!tabs.key };
      requests.push(
        {
          addSheet: {
            properties: {
              ...part,
              gridProperties: partGrid(project.gitSource),
            },
          },
        },
        { addSheet: { properties: { ...log, gridProperties: logGrid } } }
      );
    } else {
      // A cleared header does not make an existing tracker empty. Inspect both
      // complete tabs, including formulas whose displayed result is blank.
      const ranges = new URLSearchParams({ valueRenderOption: 'FORMULA' });
      ranges.append('ranges', quoted(part.title));
      ranges.append('ranges', quoted(log.title));
      const cells = await this.request(`/spreadsheets/${id}/values:batchGet?${ranges}`);
      if (!Array.isArray(cells.valueRanges) || cells.valueRanges.length !== 2)
        throw new Error('Could not check the existing tracker tabs. Try linking again.');
      const empty = cells.valueRanges.every(
        (r) => !(r.values || []).some((row) => row.some((v) => v !== ''))
      );
      if (!empty) {
        const snapshot = await this.read({
          spreadsheetId: id,
          partSheetId: part.sheetId,
          logSheetId: log.sheetId,
          ...tabs.scope,
        });
        if (!tabs.key && !parts.some((p) => snapshot.link.keys.includes(sheetKey(p.id, p.revision))))
          throw new Error(
            'This tracker has no matching part IDs and revisions. Open the matching CutPilot project or create a new sheet.'
          );
        if (tabs.key && !snapshot.rows.length) {
          if (snapshot.events.size)
            throw new Error(
              'The assembly has a cutting history but no part rows. Restore its rows before linking.'
            );
          await this.request(`/spreadsheets/${id}:batchUpdate`, {
            method: 'POST',
            body: {
              requests: [
                ...snapshot.branchEdits,
                ...appendPartRows(snapshot, parts, project.materialChoices),
              ],
            },
          });
          return this.publicSnapshot(await this.readAfterWrite(snapshot.link));
        }
        const upgrade = [
          ...upgradeFormat(snapshot),
          ...appendPartRows(snapshot, [], project.materialChoices),
        ];
        if (upgrade.length)
          await this.request(`/spreadsheets/${id}:batchUpdate`, {
            method: 'POST',
            body: { requests: upgrade },
          });
        return this.publicSnapshot(upgrade.length ? await this.readAfterWrite(snapshot.link) : snapshot);
      }
      if (tabs.key && !created)
        throw new Error('This branch tracker was cleared. Restore it or create a new spreadsheet.');
      if (part.gridProperties.columnCount < HEADERS.length)
        requests.push({
          updateSheetProperties: {
            properties: { sheetId: part.sheetId, gridProperties: { columnCount: HEADERS.length } },
            fields: 'gridProperties.columnCount',
          },
        });
      if (part.gridProperties.rowCount < parts.length + 1)
        requests.push({
          updateSheetProperties: {
            properties: { sheetId: part.sheetId, gridProperties: { rowCount: parts.length + 1 } },
            fields: 'gridProperties.rowCount',
          },
        });
      if (log.gridProperties.columnCount < 8)
        requests.push({
          updateSheetProperties: {
            properties: { sheetId: log.sheetId, gridProperties: { columnCount: 8 } },
            fields: 'gridProperties.columnCount',
          },
        });
    }
    if (tabs.key && (!part.gridProperties || created)) {
      for (const [role, sheet] of [
        ['parts', part],
        ['log', log],
      ]) {
        const metadataKey = 'cutpilot.' + role;
        const metadataId =
          createHash('sha256')
            .update(metadataKey + tabs.key)
            .digest()
            .readUInt32BE() >>> 1 || 1;
        requests.push({
          createDeveloperMetadata: {
            developerMetadata: {
              metadataId,
              metadataKey,
              metadataValue: tabs.key,
              location: { sheetId: sheet.sheetId },
              visibility: 'DOCUMENT',
            },
          },
        });
      }
    }
    requests.push(
      ...initialRequests(
        parts,
        part.sheetId,
        log.sheetId,
        log.title,
        tabs.key ? BRANCH : MASTER,
        formatMarker(meta.sheets.find((s) => s.properties.sheetId === part.sheetId)),
        tabs.scope,
        project.materialChoices,
        meta.sheets.filter((s) => s.developerMetadata?.some((m) => m.metadataKey === 'cutpilot.parts')).length
      )
    );
    await this.request(`/spreadsheets/${id}:batchUpdate`, { method: 'POST', body: { requests } });
    return this.publicSnapshot(
      await this.readAfterWrite({
        spreadsheetId: id,
        partSheetId: part.sheetId,
        logSheetId: log.sheetId,
        ...tabs.scope,
      })
    );
  }
  async sync(link, pending, operator, partUpdates = []) {
    if (!Array.isArray(pending) || pending.length > 10000)
      throw new Error('Invalid pending cutting updates.');
    const snapshot = await this.read(link),
      unique = new Map();
    const { requests, receipts, newKeys } = planPartUpdates(
      snapshot,
      partUpdates,
      operator,
      link.materialChoices
    );
    requests.unshift(...upgradeFormat(snapshot));
    for (const raw of pending) {
      const event = checkedEvent(raw),
        key = sheetKey(event.partId, event.revision);
      const previous = unique.get(event.id);
      if (
        previous &&
        (previous.partId !== event.partId ||
          previous.revision !== event.revision ||
          previous.delta !== event.delta)
      )
        throw new Error('Conflicting pending cutting event IDs.');
      unique.set(event.id, event);
      if (!snapshot.link.keys.includes(key) && !newKeys.has(key))
        throw new Error(
          'A pending cut refers to a missing part or changed revision. Restore that revision before syncing.'
        );
      const existing = snapshot.events.get(event.id);
      if (existing && (existing.key !== key || existing.delta !== event.delta))
        throw new Error('A cutting update conflicts with an existing event.');
    }
    const missing = [...unique.values()].filter((e) => !snapshot.events.has(e.id));
    const rows = missing.map((e) => ({
      values: [
        e.id,
        logKey(link, sheetKey(e.partId, e.revision)),
        e.delta,
        e.at,
        operatorLabel(e.by) || operator,
      ].map(cell),
    }));
    rows.push(...receipts);
    if (rows.length)
      requests.push({ appendCells: { sheetId: link.logSheetId, rows, fields: 'userEnteredValue' } });
    if (requests.length && snapshot.layout === BRANCH && !newKeys.size)
      requests.push(updated(link.partSheetId));
    if (requests.length)
      await this.request(`/spreadsheets/${link.spreadsheetId}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      });
    const latest = requests.length ? await this.readAfterWrite(link) : snapshot;
    const acknowledgedParts = partUpdates
      .filter(
        (u) =>
          latest.link.keys.includes(sheetKey(u.part.id, u.part.revision)) &&
          (!u.publishReview || latest.events.has('review-' + (u.reviewId ?? u.id))) &&
          (!u.quantityId || latest.events.has('quantity-' + u.quantityId)) &&
          (!u.nameId || latest.events.has('name-' + u.nameId)) &&
          (!u.commentId || latest.events.has('comment-' + u.commentId))
      )
      .map((u) => u.id);
    return this.publicSnapshot(
      latest,
      [...unique.keys()].filter((id) => latest.events.has(id)),
      acknowledgedParts
    );
  }
  // Existing compact reports remain usable. Prefer the live tracker for this
  // exact branch, model and configuration, including after switching to GitHub.
  async report(input, project, preview = false) {
    if (!project.gitSource || !project.teamBase) throw new Error('Join a shared assembly first.');
    if (!input && !preview) return (await this.create(project)).link;
    const id = spreadsheetId(input),
      meta = await this.metadata(id),
      tabs = trackerTabs(project);
    // Keep previously published trackers readable without migrating live data.
    const source = project.gitSource;
    const oldKey = createHash('sha256')
      .update(
        JSON.stringify([
          source.repository.toLowerCase(),
          source.branch,
          source.assembly,
          source.configuration || '',
        ])
      )
      .digest('hex');
    const marked = (role, key = tabs.key) =>
      meta.sheets.filter((s) =>
        s.developerMetadata?.some((m) => m.metadataKey === 'cutpilot.' + role && m.metadataValue === key)
      );
    const legacy = !marked('parts').length && !marked('log').length;
    const key = legacy ? oldKey : tabs.key;
    const partsTabs = marked('parts', key),
      logs = marked('log', key),
      found = marked('report', oldKey);
    if (partsTabs.length || logs.length) {
      if (partsTabs.length !== 1 || logs.length !== 1)
        throw new Error('Missing or duplicate CutPilot tabs for this assembly. Check the spreadsheet.');
      const part = partsTabs[0],
        link = {
          spreadsheetId: id,
          partSheetId: part.properties.sheetId,
          logSheetId: logs[0].properties.sheetId,
          ...(legacy ? {} : tabs.scope),
        };
      if (!preview) {
        const publication = randomUUID();
        const result = await this.upload(link, project, publication);
        return { ...result.link, publication };
      }
      if (preview === 'ensure') {
        const snapshot = await this.read(link);
        const missing = this.parts(project).filter(
          (p) => !snapshot.link.keys.includes(sheetKey(p.id, p.revision))
        );
        const requests = [
          ...upgradeFormat(snapshot),
          ...appendPartRows(snapshot, missing, project.materialChoices),
        ];
        if (requests.length)
          await this.request('/spreadsheets/' + id + ':batchUpdate', { method: 'POST', body: { requests } });
        return snapshot.link;
      }
      const result =
        preview === true
          ? this.publicSnapshot(await this.read(link))
          : await this.sync({ ...link, materialChoices: project.materialChoices }, [], '');
      const publication = part.developerMetadata.find(
        (m) => m.metadataKey === publicationKey(link)
      )?.metadataValue;
      if (link.assemblyKey && !result.rows.length) {
        if (preview === true) throw new Error('Publish a report for this assembly first.');
        return { spreadsheetId: id, url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit' };
      }
      const rows = result.rows.map(
        ({ partId, revision, name, material, grain, stockThickness, quantity, spare, cut, notes }) => ({
          ...(grain ? { grain } : {}),
          partId,
          revision,
          name,
          material,
          stockThickness,
          quantity,
          spare: spare ?? 0,
          cut,
          notes,
        })
      );
      return { ...result.link, formatted: true, publication, rows };
    }
    if (found.length > 1) throw new Error('Duplicate cutting reports for this assembly.');
    if (!found.length) {
      if (preview === 'watch')
        return { spreadsheetId: id, url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit' };
      if (preview === true) throw new Error('Publish a report for this assembly first.');
      return (await this.connect(id, project)).link;
    }
    const parts = preview ? [] : this.parts(project);
    const headers = [
      'Part label',
      'Material',
      'Thickness (mm)',
      'Required',
      'Spare',
      'Pieces cut',
      'Comments',
      'CutPilot ID',
      'Revision',
    ];
    const warning =
      '⚠ ' +
      editAdvice +
      '\nIn Sheets, edit only columns B–G (material, thickness, quantities, cut counts and comments). Changes to labels, IDs, headers or the table structure can break sync.';
    const sheet = found[0].properties;
    const marker = found[0]?.developerMetadata?.find((m) => m.metadataKey === 'cutpilot.publication');
    let hasWarning = false;
    const sheetId = sheet.sheetId;
    const link = {
      spreadsheetId: id,
      url: 'https://docs.google.com/spreadsheets/d/' + id + '/edit#gid=' + sheetId,
    };
    const requests = [];
    {
      const range = encodeURIComponent(quoted(sheet.title) + '!A:I');
      const result = await this.request(
        '/spreadsheets/' + id + '/values/' + range + '?valueRenderOption=UNFORMATTED_VALUE'
      );
      const values = result.values || [];
      hasWarning = values[0]?.[0]?.startsWith?.('⚠') === true;
      const [heading, ...rows] = hasWarning ? values.slice(1) : values;
      if (JSON.stringify(heading) !== JSON.stringify(headers))
        throw new Error('Report columns changed. Restore the CutPilot headers before continuing.');
      if (preview) {
        const changes = rows
          .filter((r) => r.length)
          .map(([name, material, thickness, quantity, spare, cut, notes, partId, revision]) => {
            if (
              !partId ||
              typeof partId !== 'string' ||
              typeof revision !== 'string' ||
              typeof name !== 'string' ||
              typeof material !== 'string' ||
              (thickness !== '' && !validThickness(thickness)) ||
              ![quantity, spare, cut].every(Number.isInteger)
            )
              throw new Error('A report row is missing its identity, label or quantity.');
            return {
              name,
              material,
              quantity,
              spare,
              cut,
              notes: String(notes ?? ''),
              partId,
              revision,
              stockThickness: thickness || undefined,
            };
          });
        return { ...link, rows: changes, publication: marker?.metadataValue };
      }
      if (parts.length + 2 > sheet.gridProperties.rowCount)
        requests.push({
          appendDimension: {
            sheetId,
            dimension: 'ROWS',
            length: parts.length + 2 - sheet.gridProperties.rowCount,
          },
        });
    }
    const values = [
      [warning],
      headers,
      ...parts.map((p) => [
        p.name,
        p.material,
        stockThickness(p),
        p.quantity,
        p.spare ?? 0,
        p.cut,
        p.notes,
        p.id,
        p.revision,
      ]),
    ];
    requests.push({
      updateCells: {
        range: { sheetId, startColumnIndex: 0, endColumnIndex: headers.length },
        rows: values.map((row) => ({ values: row.map(cell) })),
        fields: 'userEnteredValue',
      },
    });
    const banner = { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 7 };
    if (!hasWarning) requests.push({ mergeCells: { range: banner, mergeType: 'MERGE_ALL' } });
    requests.push(
      {
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { frozenRowCount: 2 } },
          fields: 'gridProperties.frozenRowCount',
        },
      },
      {
        repeatCell: {
          range: banner,
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 1, green: 0.94, blue: 0.76 },
              textFormat: { bold: true, foregroundColor: { red: 0.35, green: 0.21, blue: 0.02 } },
              verticalAlignment: 'MIDDLE',
              wrapStrategy: 'WRAP',
            },
          },
          fields:
            'userEnteredFormat.backgroundColor,userEnteredFormat.textFormat,userEnteredFormat.verticalAlignment,userEnteredFormat.wrapStrategy',
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: 1 },
          properties: { pixelSize: 76 },
          fields: 'pixelSize',
        },
      }
    );
    // A republish replaces the report, so readers must start a fresh baseline.
    const publication = randomUUID();
    requests.push(publicationRequest(sheetId, marker, publication));
    await this.request('/spreadsheets/' + id + ':batchUpdate', { method: 'POST', body: { requests } });
    return { ...link, publication };
  }
  async upload(link, project, publication) {
    const parts = this.parts(project),
      requests = [],
      newParts = [];
    let snapshot = await this.read(link);
    if (snapshot.layout === BRANCH) {
      if (!project.gitSource || branchScope(project.gitSource).assemblyKey !== link.assemblyKey)
        throw new Error('Relink this assembly before uploading.');
      requests.push(updated(link.partSheetId));
    }
    if (snapshot.layout === LEGACY) {
      if (snapshot.hasExtraColumns || snapshot.hasUntrackedRows)
        throw new Error(
          'The old CutPilot tab has extra columns or notes outside its part rows. Keep that tab and create a new tracker for the updated format.'
        );
      const historical = snapshot.rows.map((row) => ({
        ...row,
        id: row.partId,
        cut: row.startingCut,
        cutDate: row.startingDate,
      }));
      const migration = initialRequests(
        historical,
        link.partSheetId,
        link.logSheetId,
        snapshot.logTitle,
        MASTER,
        snapshot.marker
      );
      // Keep every row in place, including gaps, and retain the original baseline
      // key even if a revision was edited directly in Sheets.
      const rows = Array.from({ length: Math.max(0, ...snapshot.rows.map((r) => r.rowIndex)) + 1 }, () => ({
        values: HEADERS.map(() => cell('')),
      }));
      rows[0] = { values: HEADERS.map(cell) };
      historical.forEach((_p, i) => {
        const migrated = migration[0].updateCells.rows[i + 1];
        migrated.values[MASTER.cut] = cell(snapshot.rows[i].cut);
        migrated.values[MASTER.syncedCut] = cell(snapshot.rows[i].cut);
        migrated.values[MASTER.baselineKey] = cell(snapshot.rows[i].startingKey);
        rows[snapshot.rows[i].rowIndex] = migrated;
      });
      migration[0].updateCells.rows = rows;
      migration.unshift({
        setDataValidation: {
          range: {
            sheetId: link.partSheetId,
            startRowIndex: 1,
            startColumnIndex: LEGACY.reviewed,
            endColumnIndex: LEGACY.reviewed + 1,
          },
        },
      });
      if (snapshot.partColumnCount < HEADERS.length)
        migration.unshift({
          updateSheetProperties: {
            properties: { sheetId: link.partSheetId, gridProperties: { columnCount: HEADERS.length } },
            fields: 'gridProperties.columnCount',
          },
        });
      await this.request(`/spreadsheets/${link.spreadsheetId}:batchUpdate`, {
        method: 'POST',
        body: { requests: migration },
      });
      snapshot = await this.read(link);
    }
    const published = publication
      ? new Map(parts.map((p) => [sheetKey(p.id, p.revision), p.cut]))
      : undefined;
    requests.push(...upgradeFormat(snapshot, published));
    const appendIndex = requests.length;
    if (publication)
      requests.push(
        publicationRequest(link.partSheetId, snapshot.publication, publication, publicationKey(link))
      );
    const existing = new Map(snapshot.rows.map((r) => [sheetKey(r.partId, r.revision), r]));
    for (const p of parts) {
      const row = existing.get(sheetKey(p.id, p.revision));
      if (!row) {
        newParts.push(p);
        continue;
      }
      // The sheet owns its drawing link. Leave that cell, comments and cut totals alone on upload.
      const values = partRow(p, snapshot.logTitle, snapshot.layout, link.assemblyKey, snapshot.inches).values;
      if (snapshot.layout === BRANCH)
        requests.push(writeCell(link.partSheetId, row.rowIndex, BRANCH.syncedGrain, grainLabel(p)));
      const spans =
        snapshot.layout === BRANCH
          ? [
              [BRANCH.required, BRANCH.spare + 1],
              [BRANCH.material, BRANCH.grainAngle + 1],
              [BRANCH.syncedMaterial, BRANCH.syncedMaterial + 1],
              [BRANCH.reviewed, BRANCH.reviewed + 1],
              [BRANCH.revision, BRANCH.revision + 1],
              [BRANCH.cadFile, BRANCH.subsystem + 1],
              ...(publication
                ? [
                    [BRANCH.name, BRANCH.name + 1],
                    [BRANCH.notes, BRANCH.notes + 1],
                    [BRANCH.baselineOperators, BRANCH.baselineOperators + 1],
                  ]
                : []),
            ]
          : [
              ...(publication
                ? [
                    [MASTER.name, MASTER.subsystem],
                    [MASTER.notes, MASTER.notes + 1],
                  ]
                : []),
              [MASTER.subsystem, MASTER.pdf],
              [MASTER.material, MASTER.material + 1],
              [10, 12],
              [14, 15],
            ];
      for (const [start, end] of spans)
        requests.push({
          updateCells: {
            start: { sheetId: link.partSheetId, rowIndex: row.rowIndex, columnIndex: start },
            rows: [{ values: values.slice(start, end) }],
            fields: 'userEnteredValue,userEnteredFormat.textFormat.link',
          },
        });
    }
    requests.splice(
      appendIndex,
      0,
      ...appendPartRows(snapshot, newParts, [
        ...(project.materialChoices || []),
        ...parts.map((p) => p.material),
      ])
    );
    if (requests.length)
      await this.request(`/spreadsheets/${link.spreadsheetId}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      });
    return this.publicSnapshot(await this.readAfterWrite(link));
  }
}
module.exports = {
  GoogleSheets,
  spreadsheetId,
  sheetKey,
  partRow,
  initialRequests,
  parseSnapshot,
  BRANCH,
  HEADERS,
  LEGACY_HEADERS,
  MASTER,
  LEGACY,
  LOG_HEADERS,
  AGGREGATE,
  cell,
  formula,
};
