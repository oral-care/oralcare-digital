import { deflateRawSync } from "node:zlib";

// The Excel files (plan 4.17), written without an extra package: the Office
// Open XML parts of a workbook in a zip. Strings are inline, and the first row
// of every sheet is bold and stays in view. The zip has a fixed date, so the
// same sheets always give the same bytes. Pure module.

export type Cell = string | number | null;
export type Sheet = { name: string; rows: Cell[][]; widths?: number[] };

/** A complete .xlsx file (Office Open XML in a zip) with one worksheet per sheet. */
export function xlsx(sheets: Sheet[]): Uint8Array {
  if (sheets.length === 0) throw new RangeError("A workbook needs at least one sheet.");
  const names = sheetNames(sheets.map((sheet) => sheet.name));
  return zip([
    ["[Content_Types].xml", contentTypes(sheets.length)],
    ["_rels/.rels", ROOT_RELS],
    ["xl/workbook.xml", workbook(names)],
    ["xl/_rels/workbook.xml.rels", workbookRels(sheets.length)],
    ["xl/styles.xml", STYLES],
    ...sheets.map((sheet, i): Part => [`xl/worksheets/sheet${i + 1}.xml`, worksheet(sheet)]),
  ]);
}

// XML text. XML 1.0 has no other control characters than tab, line feed and
// carriage return, and no lone surrogates, so those are left out.

const INVALID =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const clean = (text: string) => text.replace(INVALID, "");
const escape = (text: string) => clean(text).replace(/[&<>"']/g, (c) => ENTITIES[c] ?? c);

// Sheet names. Excel allows 31 characters, none of []:*?/\, no apostrophe
// first or last, and no two names that differ only in case.

const MAX_NAME = 31;

/** The first characters of the text, without splitting a surrogate pair. */
function cut(text: string, length: number): string {
  const part = text.slice(0, length);
  return /[\ud800-\udbff]$/.test(part) ? part.slice(0, -1) : part;
}

const tidy = (name: string) => name.replace(/^[\s']+|[\s']+$/g, "");

function sheetNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name, i) => {
    const base = tidy(cut(tidy(clean(name).replace(/[[\]:*?/\\]/g, " ")), MAX_NAME)) || `Sheet${i + 1}`;
    let unique = base;
    for (let n = 2; taken.has(unique.toLowerCase()); n++) {
      const suffix = ` ${n}`;
      unique = cut(base, MAX_NAME - suffix.length).trimEnd() + suffix;
    }
    taken.add(unique.toLowerCase());
    return unique;
  });
}

// The parts of the workbook.

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
const DOC_RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const numbers = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

function contentTypes(count: number): string {
  const sheets = numbers(count)
    .map((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${TYPE}.worksheet+xml"/>`)
    .join("");
  return (
    `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/>` +
    `${sheets}</Types>`
  );
}

const ROOT_RELS =
  `${HEAD}<Relationships xmlns="${RELS}">` +
  `<Relationship Id="rId1" Type="${DOC_RELS}/officeDocument" Target="xl/workbook.xml"/>` +
  "</Relationships>";

function workbook(names: string[]): string {
  const sheets = names
    .map((name, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join("");
  return (
    `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${DOC_RELS}">` +
    `<bookViews><workbookView/></bookViews><sheets>${sheets}</sheets></workbook>`
  );
}

/** The sheets are rId1 to rIdN and the styles come after them. */
function workbookRels(count: number): string {
  const sheets = numbers(count)
    .map((n) => `<Relationship Id="rId${n}" Type="${DOC_RELS}/worksheet" Target="worksheets/sheet${n}.xml"/>`)
    .join("");
  return (
    `${HEAD}<Relationships xmlns="${RELS}">${sheets}` +
    `<Relationship Id="rId${count + 1}" Type="${DOC_RELS}/styles" Target="styles.xml"/></Relationships>`
  );
}

// Style 0 is the default and style 1 is bold, for the first row.
const STYLES =
  `${HEAD}<styleSheet xmlns="${MAIN}">` +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

const FROZEN =
  '<sheetViews><sheetView workbookViewId="0">' +
  '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
  "</sheetView></sheetViews>";

/** The column's letters: 0 is A, 25 is Z, 26 is AA. */
function column(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** An empty cell and a number that isn't finite are left out. */
function cell(value: Cell, ref: string, bold: boolean): string {
  const style = bold ? ' s="1"' : "";
  if (typeof value === "string") {
    return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escape(value)}</t></is></c>`;
  }
  if (value === null || !Number.isFinite(value)) return "";
  return `<c r="${ref}"${style}><v>${value}</v></c>`;
}

function worksheet({ rows, widths = [] }: Sheet): string {
  // Excel's widths go from just above 0 to 255.
  const cols = widths
    .map((width, i) =>
      Number.isFinite(width) && width > 0
        ? `<col min="${i + 1}" max="${i + 1}" width="${Math.min(width, 255)}" customWidth="1"/>`
        : "",
    )
    .join("");
  const data = rows
    .map((row, r) => {
      const cells = row.map((value, c) => cell(value, `${column(c)}${r + 1}`, r === 0)).join("");
      return cells ? `<row r="${r + 1}">${cells}</row>` : "";
    })
    .join("");
  // The schema wants the views first, then the columns, then the cells.
  return (
    `${HEAD}<worksheet xmlns="${MAIN}">${rows.length > 1 ? FROZEN : ""}` +
    `${cols ? `<cols>${cols}</cols>` : ""}<sheetData>${data}</sheetData></worksheet>`
  );
}

// The zip: a local header and the deflated data for each part, then the
// central directory and the record that ends it. Without zip64, which no
// export comes near (4 GB).

type Part = [name: string, xml: string];
type Field = [bytes: 2 | 4, value: number];

const DOS_TIME = 0; // 00:00
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Little-endian fields of 2 or 4 bytes. */
function fields(...values: Field[]): Uint8Array {
  const out = new Uint8Array(values.reduce((sum, [bytes]) => sum + bytes, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [bytes, value] of values) {
    if (bytes === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += bytes;
  }
  return out;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function zip(parts: Part[]): Uint8Array {
  const encoder = new TextEncoder();
  const files: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  for (const [name, xml] of parts) {
    const path = encoder.encode(name);
    const data = encoder.encode(xml);
    const packed = deflateRawSync(data);
    // Version 2.0, no flags, deflate, the fixed date, CRC, sizes, name and no extra field.
    const shared: Field[] = [
      [2, 20],
      [2, 0],
      [2, 8],
      [2, DOS_TIME],
      [2, DOS_DATE],
      [4, crc32(data)],
      [4, packed.length],
      [4, data.length],
      [2, path.length],
      [2, 0],
    ];
    const local = fields([4, 0x04034b50], ...shared);
    // Made by version 2.0, then no comment, disk 0, no attributes and where the part starts.
    directory.push(
      fields([4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]),
      path,
    );
    files.push(local, path, packed);
    offset += local.length + path.length + packed.length;
  }
  const central = concat(directory);
  const end = fields(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, parts.length],
    [2, parts.length],
    [4, central.length],
    [4, offset],
    [2, 0],
  );
  return concat([...files, central, end]);
}
