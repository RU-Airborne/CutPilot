const { createHash } = require('node:crypto');
const fmt = require('../backend/tracker-format.json');

const FORMAT_KEY = 'cutpilot.trackerFormat';
const FORMAT_VERSION = 'sa26-2';

function dimensionSize(sheetId, dimension, startIndex, endIndex, pixelSize) {
  return {
    updateDimensionProperties: {
      range: { sheetId, dimension, startIndex, ...(endIndex === undefined ? {} : { endIndex }) },
      properties: { pixelSize },
      fields: 'pixelSize',
    },
  };
}

// Match the XLSX export's minimum height and allow wrapped part names, links
// and comments to grow. Only enlarge rows; keep a teammate's taller rows.
function wrappedRowRequests(sheetId, rows, rowMetadata) {
  const requests = [];
  for (const row of rows) {
    const labels = [
      row.name,
      row.subsystem,
      row.cadFile,
      row.revision,
      '',
      row.pdfUrl,
      row.material,
      '',
      '',
      row.notes,
    ];
    let lines = 1;
    for (const [column, label] of labels.entries()) {
      const wrapped = String(label ?? '')
        .split('\n')
        .reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].length / fmt.widths[column])), 0);
      lines = Math.max(lines, wrapped);
    }
    const height = Math.round((Math.min(409, Math.max(fmt.rowHeight, 14 * lines)) * 96) / 72);
    if (height <= (rowMetadata?.[row.rowIndex]?.pixelSize ?? 0)) continue;
    const previous = requests.at(-1)?.updateDimensionProperties;
    if (previous?.range.endIndex === row.rowIndex && previous.properties.pixelSize === height)
      previous.range.endIndex++;
    else requests.push(dimensionSize(sheetId, 'ROWS', row.rowIndex, row.rowIndex + 1, height));
  }
  return requests;
}

function rgb(hex) {
  const [red, green, blue] = hex.match(/../g).map((pair) => parseInt(pair, 16) / 255);
  return { red, green, blue };
}

function formatMarker(sheet) {
  return sheet?.developerMetadata?.find((m) => m.metadataKey === FORMAT_KEY);
}

function masterFormatRequests(sheetId, marker) {
  if (marker && marker.metadataValue !== 'sa26-1') return [];
  const range = (startColumnIndex, endColumnIndex, startRowIndex = 0, endRowIndex) => ({
    sheetId,
    startColumnIndex,
    endColumnIndex,
    startRowIndex,
    ...(endRowIndex === undefined ? {} : { endRowIndex }),
  });
  const body = range(0, fmt.widths.length, 1),
    header = range(0, fmt.widths.length, 0, 1);
  const formatted = (range, format, fields) => ({
    repeatCell: {
      range,
      cell: { userEnteredFormat: format },
      fields: fields.map((f) => 'userEnteredFormat.' + f).join(','),
    },
  });
  const grid = (range, style, color) => {
    const side = { style, color: rgb(color) };
    return {
      updateBorders: {
        range,
        top: side,
        bottom: side,
        left: side,
        right: side,
        innerHorizontal: side,
        innerVertical: side,
      },
    };
  };
  const condition = (range, formula, color) => ({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [range],
        booleanRule: {
          condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: formula }] },
          format: { backgroundColor: rgb(color) },
        },
      },
    },
  });
  const headerText = {
    fontFamily: fmt.font,
    fontSize: fmt.headerSize,
    bold: true,
    foregroundColor: rgb(fmt.text),
  };
  const alignment = { horizontalAlignment: 'CENTER', verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP' };
  const requests = [
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1, frozenColumnCount: 2, hideGridlines: true },
        },
        fields: 'gridProperties.frozenRowCount,gridProperties.frozenColumnCount,gridProperties.hideGridlines',
      },
    },
    dimensionSize(sheetId, 'ROWS', 0, 1, Math.round((fmt.rowHeight * 96) / 72)),
    // Stored XLSX widths already include padding. Arial 10 uses 7 px per digit.
    ...fmt.widths.map((width, i) => dimensionSize(sheetId, 'COLUMNS', i, i + 1, Math.round(width * 7))),
    // Field masks deliberately retain hyperlinks, custom number formats and notes.
    formatted(body, { ...alignment, textFormat: { fontFamily: fmt.font, fontSize: fmt.bodySize } }, [
      ...Object.keys(alignment),
      'textFormat.fontFamily',
      'textFormat.fontSize',
    ]),
    formatted(
      header,
      { ...alignment, wrapStrategy: 'CLIP', textFormat: headerText, backgroundColor: rgb(fmt.background) },
      [...Object.keys(alignment), 'textFormat', 'backgroundColor']
    ),
    formatted(range(1, 2, 0, 1), { backgroundColor: rgb(fmt.subsystemHeader) }, ['backgroundColor']),
    formatted(range(1, 2, 1), { horizontalAlignment: 'LEFT', backgroundColor: rgb(fmt.background) }, [
      'horizontalAlignment',
      'backgroundColor',
    ]),
    formatted(range(3, 4, 1), { textFormat: { bold: true } }, ['textFormat.bold']),
    formatted(
      range(8, 9, 1),
      { textFormat: { bold: true }, numberFormat: { type: 'DATE', pattern: fmt.dateFormat } },
      ['textFormat.bold', 'numberFormat']
    ),
    formatted(range(14, 15, 1), { numberFormat: { type: 'NUMBER', pattern: '0.####' } }, ['numberFormat']),
    grid(body, 'SOLID', fmt.text),
    grid(header, 'SOLID_MEDIUM', fmt.text),
    grid(range(9, 10, 0, 1), 'SOLID', fmt.text),
    { updateBorders: { range: header, bottom: { style: 'SOLID', color: rgb(fmt.text) } } },
    grid(range(1, 2), 'SOLID', fmt.subsystemHeader),
  ];
  // Only names highlighted in the master receive a fill. Generated profile
  // suffixes, underscores and spaces do not change the identity of a label.
  const name = 'LOWER(REGEXREPLACE(REGEXREPLACE($A2," · (body )?[1-9][0-9]*$",""),"[^a-zA-Z0-9]",""))';
  if (!marker) {
    requests.push(condition(range(1, 2, 1), '=ISODD(ROW())', fmt.subsystemStripe));
    for (const [color, names] of Object.entries(fmt.partFills)) {
      const keys = names.map((label) => label.toLowerCase().replace(/[^a-z0-9]/g, ''));
      requests.push(
        condition(range(0, 1, 1), '=REGEXMATCH(' + name + ',"^(' + keys.join('|') + ')$")', color)
      );
    }
  }
  for (const [column, choices] of Object.entries(fmt.choices)) {
    const index = column.charCodeAt(0) - 65;
    requests.push({
      setDataValidation: {
        range: range(index, index + 1, 1),
        rule: {
          condition: {
            type: 'ONE_OF_LIST',
            values: choices.map((userEnteredValue) => ({ userEnteredValue })),
          },
          strict: column === 'E' || column === 'H',
          showCustomUi: true,
        },
      },
    });
  }
  requests.push({
    setDataValidation: {
      range: range(8, 9, 1),
      rule: { condition: { type: 'DATE_IS_VALID' }, strict: false },
    },
  });
  // A stable ID makes concurrent format upgrades atomic, including their rules.
  if (marker) {
    requests.push({
      updateDeveloperMetadata: {
        dataFilters: [{ developerMetadataLookup: { metadataId: marker.metadataId } }],
        developerMetadata: { metadataValue: FORMAT_VERSION },
        fields: 'metadataValue',
      },
    });
  } else {
    const metadataId =
      createHash('sha256')
        .update(FORMAT_KEY + '@' + sheetId)
        .digest()
        .readUInt32BE() >>> 1 || 1;
    requests.push({
      createDeveloperMetadata: {
        developerMetadata: {
          metadataId,
          metadataKey: FORMAT_KEY,
          metadataValue: FORMAT_VERSION,
          location: { sheetId },
          visibility: 'DOCUMENT',
        },
      },
    });
  }
  return requests;
}
module.exports = { masterFormatRequests, formatMarker, wrappedRowRequests };
