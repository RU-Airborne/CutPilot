const { createHash } = require('node:crypto');
const { lightPalette, materialPresets } = require('../backend/tracker-format.json');
const {
  BRANCH,
  cell,
  partRow,
  columnName,
  formula,
  grainDirections,
  MAX_TRACKER_ROWS,
} = require('./tracker-schema.cjs');

const firstDataRow = BRANCH.headerRow + 1;
const column = (index) => columnName(index + 1);
const catalogColumn = '$' + column(BRANCH.catalog);

function branchScope(source) {
  const hash = (fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex');
  const branchKey = hash([source.repository.toLowerCase(), source.branch]);
  const assemblyKey = hash([branchKey, source.assembly, source.configuration || '']);
  const title = source.assembly
    .split('/')
    .pop()
    .replace(/\.sld(asm|prt)$/i, '')
    .replace(/_/g, ' ');
  const assemblyTitle = [title, source.configuration === 'Default' ? '' : source.configuration]
    .filter(Boolean)
    .join(' · ');
  return { branchKey, assemblyKey, assemblyTitle };
}

const palette = lightPalette.map((hex) => hex.slice(1));
const widths = [232, 92, 83, 67, 88, 54, 119, 106, 116, 83, 91, 223, 157, 93, 260, 126];
const color = (hex) =>
  Object.fromEntries(
    ['red', 'green', 'blue'].map((k, i) => [k, parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255])
  );
const font = { fontFamily: 'EB Garamond', fontSize: 10, foregroundColor: color('000000') };
const dateFormat = { type: 'DATE', pattern: 'm/d/yyyy' };
function day() {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000 + 25569;
}
const styled = (c, format) => ({
  ...c,
  userEnteredFormat: {
    ...format,
    textFormat: { ...font, ...format.textFormat, ...c.userEnteredFormat?.textFormat },
  },
});
const merge = (sheetId, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex) => ({
  mergeCells: {
    range: { sheetId, startRowIndex, endRowIndex, startColumnIndex, endColumnIndex },
    mergeType: 'MERGE_ALL',
  },
});
const write = (sheetId, rowIndex, rows, columnIndex = 0) => ({
  updateCells: {
    start: { sheetId, rowIndex, columnIndex },
    rows,
    fields: 'userEnteredValue,userEnteredFormat,dataValidation,note',
  },
});
const updated = (sheetId) =>
  write(
    sheetId,
    1,
    [
      {
        values: [
          styled(cell(day()), {
            backgroundColor: color('efefef'),
            numberFormat: dateFormat,
            horizontalAlignment: 'CENTER',
            verticalAlignment: 'MIDDLE',
          }),
        ],
      },
    ],
    1
  );

// Match the app's light-theme swatches. Tint the fills to keep dark text legible.
const presets = new Map(Object.entries(materialPresets).map(([name, i]) => [name.toLowerCase(), i]));
const custom = lightPalette.map((_, i) => i).filter((i) => !Object.values(materialPresets).includes(i));
function materialIndex(name) {
  const key = name.trim().toLowerCase();
  const preset = presets.get(key);
  if (preset !== undefined) return preset;
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return custom[hash % custom.length];
}

// A deterministic metadata ID reserves a position in the same batch as the write.
// Another workstation targeting that position must reread the tab and retry.
function reservePosition(sheetId, kind, position, value) {
  const metadataId =
    createHash('sha256')
      .update(kind + ':' + sheetId + ':' + position)
      .digest()
      .readUInt32BE() >>> 1 || 1;
  return {
    createDeveloperMetadata: {
      developerMetadata: {
        metadataId,
        metadataKey: 'cutpilot.' + kind,
        metadataValue: value,
        location: { sheetId },
        visibility: 'DOCUMENT',
      },
    },
  };
}
function materialRequests(sheetId, existing, names) {
  const known = new Set(existing.map((name) => name.trim().toLowerCase()));
  const additions = [];
  for (const name of [...Object.keys(materialPresets), ...names]) {
    if (typeof name !== 'string' || !name.trim() || known.has(name.trim().toLowerCase())) continue;
    known.add(name.trim().toLowerCase());
    additions.push(name.trim());
  }
  if (!additions.length) return [];
  if (known.size > 1000) throw new Error('This branch has more than 1,000 material choices.');
  const requests = [
    reservePosition(sheetId, 'material', existing.length, String(existing.length)),
    write(
      sheetId,
      existing.length,
      additions.map((name) => ({ values: [cell(name)] })),
      BRANCH.catalog
    ),
  ];
  for (const [i, name] of additions.entries()) {
    const rgb = color(palette[materialIndex(name)]);
    const materialCell = '$' + column(BRANCH.material) + (firstDataRow + 1);
    const catalogCell = catalogColumn + '$' + (existing.length + i + 1);
    const backgroundColor = Object.fromEntries(Object.entries(rgb).map(([key, v]) => [key, 0.74 + v * 0.26]));
    requests.push({
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [
            {
              sheetId,
              startRowIndex: firstDataRow,
              startColumnIndex: BRANCH.material,
              endColumnIndex: BRANCH.material + 1,
            },
          ],
          booleanRule: {
            condition: {
              type: 'CUSTOM_FORMULA',
              values: [{ userEnteredValue: '=' + materialCell + '=' + catalogCell }],
            },
            format: { backgroundColor },
          },
        },
      },
    });
  }
  return requests;
}
const grainRule = {
  condition: {
    type: 'ONE_OF_LIST',
    values: grainDirections.map((userEnteredValue) => ({ userEnteredValue })),
  },
  strict: true,
  showCustomUi: true,
};
const grainHeader = 'Synced grain direction';
const editHint =
  'If you need to edit this sheet, change only Required, Spare, Pieces cut, Cut?, Material, Thickness (in), Grain Direction, Review Comments or Comments.';

// Store the last synced direction separately so a dropdown edit invalidates readiness.
// Keep the existing stock catalog column intact on upgrades and appends.
function grainSetup(sheetId, raw, columnCount) {
  if (raw[BRANCH.headerRow]?.values?.[BRANCH.syncedGrain]?.userEnteredValue?.stringValue === grainHeader)
    return [];
  if (raw.some((row) => row?.values?.[BRANCH.syncedGrain]?.userEnteredValue))
    throw new Error(
      'Column ' +
        column(BRANCH.syncedGrain) +
        ' contains other data. Move it before enabling grain direction sync.'
    );
  const requests = [];
  if (raw[1]?.values?.[2]?.userEnteredValue?.stringValue === editHint.replace('Grain Direction, ', '')) {
    requests.push({
      updateCells: {
        start: { sheetId, rowIndex: 1, columnIndex: 2 },
        rows: [{ values: [cell(editHint)] }],
        fields: 'userEnteredValue',
      },
    });
  }
  if (columnCount <= BRANCH.syncedGrain)
    requests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { columnCount: BRANCH.syncedGrain + 1 } },
        fields: 'gridProperties.columnCount',
      },
    });
  requests.push({
    updateDimensionProperties: {
      range: {
        sheetId,
        dimension: 'COLUMNS',
        startIndex: BRANCH.syncedGrain,
        endIndex: BRANCH.syncedGrain + 1,
      },
      properties: { hiddenByUser: true },
      fields: 'hiddenByUser',
    },
  });
  requests.push(write(sheetId, BRANCH.headerRow, [{ values: [cell(grainHeader)] }], BRANCH.syncedGrain));
  for (let i = firstDataRow; i < raw.length; ) {
    if (!raw[i]?.values?.[BRANCH.id]?.userEnteredValue?.stringValue) {
      i++;
      continue;
    }
    const start = i,
      rows = [];
    while (raw[i]?.values?.[BRANCH.id]?.userEnteredValue?.stringValue) {
      const grain = raw[i].values[BRANCH.grain]?.userEnteredValue?.stringValue;
      if (!grainDirections.includes(grain))
        throw new Error('Choose Parallel, Perpendicular or Free in row ' + (i + 1) + '.');
      rows.push({ values: [cell(grain)] });
      i++;
    }
    requests.push(write(sheetId, start, rows, BRANCH.syncedGrain), {
      setDataValidation: {
        range: {
          sheetId,
          startRowIndex: start,
          endRowIndex: i,
          startColumnIndex: BRANCH.grain,
          endColumnIndex: BRANCH.grain + 1,
        },
        rule: grainRule,
      },
    });
  }
  return requests;
}
function branchHeader(sheetId, tabIndex = 0) {
  const grey = { backgroundColor: color('efefef') };
  const top = Array.from({ length: BRANCH.headerRow }, () => ({
    values: Array.from({ length: widths.length }, () => styled(cell(''), grey)),
  }));
  top[0].values[0] = styled(cell('Progress Tracker'), {
    ...grey,
    verticalAlignment: 'MIDDLE',
    wrapStrategy: 'WRAP',
    textFormat: { bold: true, fontSize: 12 },
  });
  top[0].values[2] = styled(cell('Use CutPilot whenever possible to avoid conflicting edits.'), {
    backgroundColor: color('fce8e6'),
    textFormat: { bold: true, foregroundColor: color('990000') },
    verticalAlignment: 'MIDDLE',
    wrapStrategy: 'WRAP',
  });
  top[1].values[2] = styled(cell(editHint), {
    ...grey,
    verticalAlignment: 'MIDDLE',
    wrapStrategy: 'WRAP',
  });
  top[1].values[0] = styled(cell('Last Updated:'), {
    ...grey,
    textFormat: { bold: true, italic: true },
    verticalAlignment: 'MIDDLE',
    horizontalAlignment: 'CENTER',
  });
  const headers = BRANCH.headers.map((h, i) =>
    styled(cell(h), {
      backgroundColor: color(i === BRANCH.notes ? '8989eb' : 'cc0000'),
      textFormat: { bold: true, foregroundColor: color('ffffff') },
      verticalAlignment: 'MIDDLE',
      horizontalAlignment: 'CENTER',
      wrapStrategy: 'WRAP',
    })
  );
  headers[BRANCH.grainAngle].note =
    'Reference axis in degrees from CutPilot. Free grain has no rotation restriction.';

  return [
    write(sheetId, 0, [...top, { values: headers }]),
    updated(sheetId),
    write(sheetId, BRANCH.headerRow, [{ values: [cell(grainHeader)] }], BRANCH.syncedGrain),
    merge(sheetId, 0, 1, BRANCH.required, BRANCH.added + 1),
    merge(sheetId, 1, BRANCH.headerRow, 0, 1),
    merge(sheetId, 1, BRANCH.headerRow, 1, 2),
    merge(sheetId, 1, BRANCH.headerRow, BRANCH.required, BRANCH.added + 1),
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          tabColorStyle: { rgbColor: color(palette[tabIndex % palette.length]) },
          gridProperties: { frozenRowCount: firstDataRow, frozenColumnCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount,gridProperties.frozenColumnCount,tabColorStyle',
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: 1 },
        properties: { pixelSize: 32 },
        fields: 'pixelSize',
      },
    },
    ...widths.map((pixelSize, i) => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
        properties: { pixelSize, hiddenByUser: false },
        fields: 'pixelSize,hiddenByUser',
      },
    })),
    {
      updateDimensionProperties: {
        range: { sheetId, dimension: 'ROWS', startIndex: BRANCH.headerRow, endIndex: firstDataRow },
        properties: { pixelSize: 42 },
        fields: 'pixelSize',
      },
    },
    {
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: widths.length, endIndex: BRANCH.syncedGrain + 1 },
        properties: { hiddenByUser: true },
        fields: 'hiddenByUser',
      },
    },
    {
      addProtectedRange: {
        protectedRange: {
          range: {
            sheetId,
            startRowIndex: firstDataRow,
            startColumnIndex: BRANCH.operator,
            endColumnIndex: BRANCH.date + 1,
          },
          description: 'Computed from the cutting log. Record completed pieces in CutPilot.',
          warningOnly: true,
        },
      },
    },
  ];
}

// One hidden trio per editable count. Required and Spare share the 100,000 piece limit.
function addCountChoices(values, row) {
  const address = (index) => column(index) + row;
  const limits = [
    [BRANCH.required, 1, '100000-' + address(BRANCH.spare)],
    [BRANCH.spare, 0, '100000-' + address(BRANCH.required)],
    [BRANCH.cut, 0, '100000'],
  ];
  for (const [offset, [index, min, max]] of limits.entries()) {
    const first = BRANCH.choices + offset * 3;
    const count = address(index);
    values[first] = formula('=MIN(' + max + ',' + count + '+1)');
    values[first + 1] = formula('=' + count);
    values[first + 2] = formula('=MAX(' + min + ',' + count + '-1)');
    const range = '=' + address(first) + ':' + address(first + 2);
    values[index].dataValidation = {
      condition: { type: 'ONE_OF_RANGE', values: [{ userEnteredValue: range }] },
      strict: false,
      showCustomUi: true,
    };
  }
}

// A section is appended in one batch. Reserve its starting row so another
// workstation cannot place a different assembly in the same space.
function branchRows(link, parts, logTitle, start, capacity, continueSection = false) {
  const { partSheetId: sheetId, assemblyKey, assemblyTitle } = link;
  const rows = [],
    requests = [],
    merges = [];
  const end = start + parts.length + (continueSection ? 0 : 1);
  if (end > MAX_TRACKER_ROWS) throw new Error('This branch exceeds the tracker row limit.');
  if (end > capacity)
    requests.push({ appendDimension: { sheetId, dimension: 'ROWS', length: end - capacity } });
  if (start > firstDataRow)
    requests.push(reservePosition(sheetId, 'section', start, assemblyKey), updated(sheetId));
  if (!continueSection) {
    // Sheets cannot merge across the frozen Name column.
    const grey = { backgroundColor: color('b7b7b7') };
    rows.push({
      values: [
        styled(cell(assemblyTitle), {
          ...grey,
          textFormat: { bold: true },
          horizontalAlignment: 'CENTER',
        }),
        styled(cell(''), grey),
        styled(cell(''), grey),
      ],
    });
    merges.push(merge(sheetId, start, start + 1, BRANCH.required, widths.length));
  }
  const first = start + rows.length;
  for (const p of parts) {
    const row = start + rows.length;
    const { values } = partRow(p, logTitle, BRANCH, assemblyKey);
    if (!p.grain) throw new Error(p.name + ': set the grain direction in CutPilot before adding this row.');
    values[BRANCH.added] = cell(day());
    addCountChoices(values, row + 1);
    rows.push({
      values: values.map((c, i) => {
        if (i >= widths.length) return c;
        const format = {
          backgroundColor: color((row - first) % 2 ? 'ffffff' : 'e8e7fc'),
          verticalAlignment: 'BOTTOM',
          wrapStrategy: 'WRAP',
        };
        if (i === BRANCH.material)
          c.dataValidation = {
            condition: {
              type: 'ONE_OF_RANGE',
              values: [{ userEnteredValue: '=' + catalogColumn + '$1:' + catalogColumn }],
            },
            strict: true,
            showCustomUi: true,
            inputMessage: 'Choose an existing material. Add new materials in CutPilot.',
          };
        if (i === BRANCH.grain) c.dataValidation = grainRule;
        if (i === BRANCH.grainAngle) format.numberFormat = { type: 'NUMBER', pattern: '0.0#"°"' };
        if (i === BRANCH.revision) format.wrapStrategy = 'CLIP';
        if (i <= BRANCH.added)
          Object.assign(format, { horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE' });
        if (i === BRANCH.thickness) format.numberFormat = { type: 'NUMBER', pattern: '0.0######' };
        if (i === BRANCH.added || i === BRANCH.date) format.numberFormat = dateFormat;
        if (i === BRANCH.status || i === BRANCH.reviewed) {
          format.horizontalAlignment = 'CENTER';
          c.dataValidation = { condition: { type: 'BOOLEAN' }, strict: true, showCustomUi: true };
        }
        return styled(c, format);
      }),
    });
  }
  const directions = rows
    .slice(first - start)
    .map(({ values }) => ({ values: [{ userEnteredValue: values[BRANCH.grain].userEnteredValue }] }));
  return [
    ...requests,
    write(sheetId, start, rows),
    write(sheetId, first, directions, BRANCH.syncedGrain),
    ...merges,
  ];
}
module.exports = { grainSetup, materialRequests, branchScope, branchHeader, branchRows, updated };
