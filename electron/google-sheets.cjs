// Shared tracker contract. All Google calls are injected so the same code is tested offline.
const { createHash, randomUUID } = require('node:crypto');
const PARTS = 'CutPilot',
  LOG = 'CutPilot cuts';
const editAdvice = 'Edit directly in CutPilot whenever possible to avoid conflicts.';
const {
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
} = require('./tracker-schema.cjs');
const { masterFormatRequests, formatMarker, wrappedRowRequests } = require('./tracker-format.cjs');
const LOG_HEADERS = ['Event ID', 'Part key', 'Change', 'Recorded at', 'Recorded by'];
const AGGREGATE =
  '=IFERROR(QUERY(UNIQUE(A2:C),"select Col2, sum(Col3) where Col1 is not null group by Col2 label Col2 \'Part key\', sum(Col3) \'Pieces cut\'",0),"")';
function trackerTabs(project, sheets = []) {
  const source = project.gitSource;
  if (!source) return { parts: PARTS, log: LOG };
  // Branches and configurations may use identical part IDs with different quantities.
  const identity = [
    source.repository.toLowerCase(),
    source.branch,
    source.assembly,
    source.configuration || '',
  ];
  const key = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const name = source.assembly
    .split('/')
    .pop()
    .replace(/\.sld(asm|prt)$/i, '');
  const label = [name, source.branch]
    .filter(Boolean)
    .join(' · ')
    .replace(/[\[\]:*?\/\\\x00-\x1f]/g, '-')
    .replace(/^'+/, '')
    .slice(0, 74);
  const taken = new Set(sheets.map((s) => s.properties.title.toLowerCase()));
  let parts = label.replace(/'+$/, '') || 'Assembly';
  if (
    taken.has(parts.toLowerCase()) ||
    taken.has((parts + ' cuts').toLowerCase()) ||
    [PARTS, LOG].includes(parts)
  ) {
    parts += ' · ' + key.slice(0, 10);
  }
  return { key, parts, log: parts + ' cuts' };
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
function writeCell(sheetId, rowIndex, columnIndex, v) {
  return {
    updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      rows: [{ values: [cell(v)] }],
      fields: 'userEnteredValue',
    },
  };
}
function initialRequests(parts, partId, logId, logTitle = LOG, layout = MASTER, marker) {
  const rows = [
    { values: layout.headers.map(cell) },
    ...parts.map((p, i) => partRow(p, i + 2, logTitle, layout)),
  ];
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
      updateDimensionProperties: {
        range: { sheetId: logId, dimension: 'COLUMNS', startIndex: 6, endIndex: 8 },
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
function columnName(count) {
  let name = '';
  for (let n = count; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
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
  assertHeaders(log, LOG_HEADERS, 'The cut log');
  if (log[0]?.values?.[6]?.userEnteredValue?.formulaValue !== AGGREGATE)
    throw new Error('The cutting log total formula was changed. Restore it before syncing.');
  const events = new Map(),
    totals = new Map(),
    lastCuts = new Map(),
    lastEvent = new Map();
  for (const r of log.slice(1)) {
    const [id, key, delta] = [0, 1, 2].map((i) => value(r.values?.[i]));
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
  const editable = layout === MASTER && value(raw[0].values[MASTER.syncedCut]) === HEADERS[MASTER.syncedCut];
  if (
    layout === MASTER &&
    !editable &&
    raw.some((r) => {
      const c = r?.values?.[MASTER.syncedCut];
      return value(c) !== '' || c?.userEnteredValue?.formulaValue;
    })
  )
    throw new Error('Column U contains other data. Move it to a free column before enabling Pieces cut.');
  const counts = [];
  const oldDisplay = displayFormulas(logSheet.properties.title, true);
  for (let i = 1; i < raw.length; i++) {
    const values = raw[i]?.values || [],
      get = (key) => value(values[layout[key]]);
    const id = get('id');
    if (!id) continue;
    const name = String(get('name')),
      revision = String(get('revision') || ''),
      thickness = get('thickness');
    if (thickness !== '' && !validThickness(thickness))
      throw new Error(`${name}: sheet thickness must be a positive number in mm.`);
    const key = sheetKey(id, revision);
    if (keys.has(key)) throw new Error('Duplicate part and revision in the linked sheet.');
    keys.add(key);
    const startingCut = Number(get('baseline')),
      startingKey = String(get('baselineKey')),
      startingDate = String(get('baselineDate'));
    if (!Number.isInteger(startingCut) || startingCut < 0 || startingCut > 100000)
      throw new Error('Invalid starting cut count.');
    const baseline = startingKey === key ? startingCut : 0;
    const logged = baseline + (totals.get(key) || 0);
    let cut = logged;
    if (layout === MASTER) {
      const entry = values[layout.cut]?.userEnteredValue;
      const oldFormula = !editable && entry?.formulaValue === countFormula(logSheet.properties.title);
      const displayed = oldFormula ? logged : entry?.numberValue;
      const synced = editable ? values[layout.syncedCut]?.userEnteredValue?.numberValue : logged;
      if (![displayed, synced, logged].every((n) => Number.isInteger(n) && n >= 0 && n <= 100000))
        throw new Error(name + ': enter a whole number from 0 to 100000 in Pieces cut (M).');
      // M and U move together on app writes. Only their difference is a new sheet edit.
      cut = logged + displayed - synced;
      counts.push({ i, key, logged, displayed, synced, cut, oldFormula, prior: lastEvent.get(key) });
    }
    const quantity = get('required'),
      spare = layout.spare === undefined ? 0 : get('spare');
    const p = { id, name, revision, quantity, spare, cut };
    checkedPart(p);
    const expected = partRow(p, i + 1, logSheet.properties.title, layout);
    let oldStyle = false;
    for (const field of ['cut', 'remaining', 'key', 'status', 'date']) {
      const c = layout[field];
      if (c === undefined || (field === 'cut' && layout === MASTER)) continue;
      const actual = values[c]?.userEnteredValue?.formulaValue;
      if (actual === expected.values[c].userEnteredValue.formulaValue) continue;
      if ((field === 'status' || field === 'date') && actual === oldDisplay[field]) {
        oldStyle = true;
        continue;
      }
      throw new Error(name + ': a computed tracker formula was changed. Restore the formula before syncing.');
    }
    if (oldStyle) oldDisplayRows.push(i);
    rows.push({
      partId: id,
      name,
      revision,
      material: String(get('material')),
      quantity,
      cut,
      pdfUrl: String(
        values[layout.pdf]?.hyperlink ||
          values[layout.pdf]?.userEnteredFormat?.textFormat?.link?.uri ||
          get('pdf')
      ),
      reviewed: layout === LEGACY ? get('reviewed') === true : get('reviewed') === 'Ready',
      notes: String(get('notes')),
      ...(layout === MASTER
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
    counts,
    editable,
    protections: partMeta.protectedRanges || [],
    publication: partMeta.developerMetadata?.find((m) => m.metadataKey === 'cutpilot.publication'),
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
          .update(JSON.stringify([sheetId, key, prior, logged, target]))
          .digest('hex');
      adjustments.push({
        values: [
          id,
          key,
          target - logged,
          snapshot.syncedAt,
          published?.has(key) ? 'CutPilot' : 'Google Sheets',
        ].map(cell),
      });
    }
    if (oldFormula || displayed !== target) requests.push(writeCell(sheetId, i, MASTER.cut, target));
    if (!snapshot.editable || synced !== target)
      requests.push(writeCell(sheetId, i, MASTER.syncedCut, target));
  }
  if (adjustments.length)
    requests.push({
      appendCells: { sheetId: snapshot.link.logSheetId, rows: adjustments, fields: 'userEnteredValue' },
    });
  return requests;
}
function upgradeFormat(snapshot, published) {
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
function appendPartRows(snapshot, parts) {
  if (!parts.length) return [];
  const { link, layout, logTitle, metadataIds } = snapshot;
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
      rows: parts.map((p) => partRow(p, 0, logTitle, layout)),
      fields: 'userEnteredValue,userEnteredFormat.textFormat.link',
    },
  });
  return requests;
}

function planPartUpdates(snapshot, updates, email) {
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
          if (next !== current)
            requests.push({
              updateCells: {
                start: { sheetId: link.partSheetId, rowIndex: row.rowIndex, columnIndex: layout[field] },
                rows: [{ values: [cell(next)] }],
                fields: 'userEnteredValue',
              },
            });
        }
      }
      receipts.push({ values: [receiptId, key, 0, new Date().toISOString(), email].map(cell) });
    }
    if (update.publishReview) {
      const readiness = (reviewed) => (layout === LEGACY ? reviewed : reviewed ? 'Ready' : 'Not Ready');
      publish('review-' + (update.reviewId ?? update.id), [
        ['reviewed', readiness(part.reviewed), readiness(row?.reviewed)],
        ['material', part.material, row?.material],
        ['thickness', stockThickness(part), row?.stockThickness ?? ''],
      ]);
    }
    if (update.quantityId) publish('quantity-' + update.quantityId, [['required', part.quantity, row?.quantity]]);
    if (update.nameId) publish('name-' + update.nameId, [['name', part.name, row?.name]]);
    if (update.commentId) publish('comment-' + update.commentId, [['notes', part.notes, row?.notes]]);
  }
  requests.push(...appendPartRows(snapshot, newParts));
  return { requests, receipts, newKeys: new Set(newParts.map((p) => sheetKey(p.id, p.revision))) };
}

function publicationRequest(sheetId, marker, publication) {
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
            metadataKey: 'cutpilot.publication',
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
  async read(link) {
    const meta = await this.metadata(link.spreadsheetId);
    const part = meta.sheets.find((s) => s.properties.sheetId === link.partSheetId)?.properties;
    const log = meta.sheets.find((s) => s.properties.sheetId === link.logSheetId)?.properties;
    if (!part || !log) throw new Error('A linked tracker tab is missing. Relink the spreadsheet.');
    if (
      part.gridProperties.rowCount > 10001 ||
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
    return parseSnapshot(meta, grid, { partSheetId: part.sheetId, logSheetId: log.sheetId });
  }
  async readAfterWrite(link) {
    // Appends are concurrent. Size the actual rows returned by Sheets.
    const snapshot = await this.read(link);
    const requests = [...snapshot.rowSizes];
    // Reflect concurrent appends without overwriting a new, unprocessed sheet edit.
    for (const { i, displayed, synced, logged } of snapshot.counts) {
      if (displayed === synced && displayed !== logged)
        requests.push(
          writeCell(link.partSheetId, i, MASTER.cut, logged),
          writeCell(link.partSheetId, i, MASTER.syncedCut, logged)
        );
    }
    if (requests.length)
      await this.request(`/spreadsheets/${link.spreadsheetId}:batchUpdate`, {
        method: 'POST',
        body: { requests },
      });
    return snapshot;
  }
  publicSnapshot(snapshot, acknowledged = [], acknowledgedParts = []) {
    const rows = snapshot.rows.map(({ rowIndex, startingCut, startingKey, startingDate, ...row }) => row);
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
    return parts;
  }
  async create(project) {
    this.parts(project);
    const { parts, log } = trackerTabs(project);
    const title = project.gitSource?.repository || project.name;
    const meta = await this.request('/spreadsheets', {
      method: 'POST',
      body: {
        properties: { title: `${title} — CutPilot`, locale: 'en_CA' },
        sheets: [
          {
            properties: {
              sheetId: 1,
              title: parts,
              gridProperties: { rowCount: 1001, columnCount: HEADERS.length },
            },
          },
          {
            properties: {
              sheetId: 2,
              title: log,
              hidden: !!project.gitSource,
              gridProperties: { rowCount: 1000, columnCount: 8 },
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
  async connect(input, project, created = false) {
    const id = spreadsheetId(input),
      parts = this.parts(project),
      meta = await this.metadata(id);
    const tabs = trackerTabs(project, created ? [] : meta.sheets);
    const findTab = (role) => {
      const marked = tabs.key
        ? meta.sheets.filter((s) =>
            s.developerMetadata?.some(
              (m) => m.metadataKey === 'cutpilot.' + role && m.metadataValue === tabs.key
            )
          )
        : [];
      if (marked.length > 1)
        throw new Error('Duplicate assembly tabs. Remove the duplicate copy before linking.');
      if (tabs.key && !created) return marked[0]?.properties;
      return meta.sheets.find((s) => s.properties.title === tabs[role])?.properties;
    };
    let part = findTab('parts'),
      log = findTab('log');
    if (!!part !== !!log)
      throw new Error('Only one CutPilot tab exists. Rename the old tab or choose another spreadsheet.');
    const requests = [];
    if (!part) {
      const next = Math.max(...meta.sheets.map((s) => s.properties.sheetId), 0) + 1;
      part = { sheetId: next, title: tabs.parts };
      log = { sheetId: next + 1, title: tabs.log, hidden: !!tabs.key };
      requests.push(
        {
          addSheet: {
            properties: { ...part, gridProperties: { rowCount: 1001, columnCount: HEADERS.length } },
          },
        },
        { addSheet: { properties: { ...log, gridProperties: { rowCount: 1000, columnCount: 8 } } } }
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
        });
        if (!tabs.key && !parts.some((p) => snapshot.link.keys.includes(sheetKey(p.id, p.revision))))
          throw new Error(
            'This tracker has no matching part IDs and revisions. Open the matching CutPilot project or create a new sheet.'
          );
        const upgrade = upgradeFormat(snapshot);
        if (upgrade.length)
          await this.request(`/spreadsheets/${id}:batchUpdate`, {
            method: 'POST',
            body: { requests: upgrade },
          });
        return this.publicSnapshot(upgrade.length ? await this.readAfterWrite(snapshot.link) : snapshot);
      }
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
        MASTER,
        formatMarker(meta.sheets.find((s) => s.properties.sheetId === part.sheetId))
      )
    );
    await this.request(`/spreadsheets/${id}:batchUpdate`, { method: 'POST', body: { requests } });
    return this.publicSnapshot(
      await this.readAfterWrite({ spreadsheetId: id, partSheetId: part.sheetId, logSheetId: log.sheetId })
    );
  }
  async sync(link, pending, email, partUpdates = []) {
    if (!Array.isArray(pending) || pending.length > 10000)
      throw new Error('Invalid pending cutting updates.');
    const snapshot = await this.read(link),
      unique = new Map();
    const { requests, receipts, newKeys } = planPartUpdates(snapshot, partUpdates, email);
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
      values: [e.id, sheetKey(e.partId, e.revision), e.delta, e.at, email].map(cell),
    }));
    rows.push(...receipts);
    if (rows.length)
      requests.push({ appendCells: { sheetId: link.logSheetId, rows, fields: 'userEnteredValue' } });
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
    const marked = (role) =>
      meta.sheets.filter((s) =>
        s.developerMetadata?.some((m) => m.metadataKey === 'cutpilot.' + role && m.metadataValue === tabs.key)
      );
    const partsTabs = marked('parts'),
      logs = marked('log'),
      found = marked('report');
    if (partsTabs.length || logs.length) {
      if (partsTabs.length !== 1 || logs.length !== 1)
        throw new Error('Missing or duplicate CutPilot tabs for this assembly. Check the spreadsheet.');
      const part = partsTabs[0],
        link = {
          spreadsheetId: id,
          partSheetId: part.properties.sheetId,
          logSheetId: logs[0].properties.sheetId,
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
        const requests = [...upgradeFormat(snapshot), ...appendPartRows(snapshot, missing)];
        if (requests.length)
          await this.request('/spreadsheets/' + id + ':batchUpdate', { method: 'POST', body: { requests } });
        return snapshot.link;
      }
      const result =
        preview === true ? this.publicSnapshot(await this.read(link)) : await this.sync(link, [], '');
      const publication = part.developerMetadata.find(
        (m) => m.metadataKey === 'cutpilot.publication'
      )?.metadataValue;
      const rows = result.rows.map(
        ({ partId, revision, name, material, stockThickness, quantity, spare, cut, notes }) => ({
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
    if (publication) requests.push(publicationRequest(link.partSheetId, snapshot.publication, publication));
    const existing = new Map(snapshot.rows.map((r) => [sheetKey(r.partId, r.revision), r]));
    for (const p of parts) {
      const row = existing.get(sheetKey(p.id, p.revision));
      if (!row) {
        newParts.push(p);
        continue;
      }
      // The sheet owns its drawing link. Leave that cell, comments and cut totals alone on upload.
      const values = partRow(p, 0, snapshot.logTitle).values;
      for (const [start, end] of [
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
      ])
        requests.push({
          updateCells: {
            start: { sheetId: link.partSheetId, rowIndex: row.rowIndex, columnIndex: start },
            rows: [{ values: values.slice(start, end) }],
            fields: 'userEnteredValue,userEnteredFormat.textFormat.link',
          },
        });
    }
    requests.push(...appendPartRows(snapshot, newParts));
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
  HEADERS,
  LEGACY_HEADERS,
  MASTER,
  LEGACY,
  LOG_HEADERS,
  AGGREGATE,
  cell,
  formula,
};
