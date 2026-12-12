import { crc32, inflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { type Cell, type Sheet, xlsx } from "./xlsx";

// The Excel writer (plan 4.17). The small reader below opens the zip from the
// end record through the central directory, as Excel does, and checks every
// part's CRC and sizes against its own inflated data.

const decoder = new TextDecoder("utf-8", { fatal: true });

function unzip(file: Uint8Array): Map<string, string> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const end = file.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  expect(view.getUint16(end + 8, true)).toBe(count);
  let at = view.getUint32(end + 16, true);
  expect(at + view.getUint32(end + 12, true)).toBe(end);
  const parts = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(file.subarray(at + 46, at + 46 + nameLength));
    // The local header repeats the central one, from the version to the extra field.
    expect(view.getUint32(local, true)).toBe(0x04034b50);
    expect(file.subarray(local + 4, local + 30)).toEqual(file.subarray(at + 6, at + 32));
    expect(decoder.decode(file.subarray(local + 30, local + 30 + nameLength))).toBe(name);
    const start = local + 30 + nameLength + view.getUint16(local + 28, true);
    const data = inflateRawSync(file.subarray(start, start + packedSize));
    expect(method).toBe(8);
    expect(data.length).toBe(size);
    expect(crc32(data)).toBe(crc);
    parts.set(name, decoder.decode(data));
    at += 46 + nameLength + extra + comment;
  }
  expect(at).toBe(end);
  return parts;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescape = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name] ?? "");

const sheetXml = (file: Uint8Array, n = 1) => unzip(file).get(`xl/worksheets/sheet${n}.xml`) ?? "";
const oneSheet = (rows: Cell[][], widths?: number[]) => sheetXml(xlsx([{ name: "Sheet", rows, widths }]));

/** Each cell's reference with the cell's XML, in order. */
const cells = (xml: string) =>
  [...xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*>.*?<\/c>/g)].map((m) => [m[1] ?? "", m[0]] as const);
const texts = (xml: string) =>
  [...xml.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map((m) => unescape(m[1] ?? ""));

function sheetNames(names: string[]): string[] {
  const xml = unzip(xlsx(names.map((name) => ({ name, rows: [] })))).get("xl/workbook.xml") ?? "";
  return [...xml.matchAll(/<sheet name="([^"]*)"/g)].map((m) => unescape(m[1] ?? ""));
}

describe("xlsx", () => {
  it("writes every part, in a zip whose CRCs and sizes match", () => {
    const parts = unzip(
      xlsx([
        { name: "Summary", rows: [["Created"]] },
        { name: "Clinics", rows: [] },
      ]),
    );
    expect([...parts.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    for (const xml of parts.values()) expect(xml.startsWith('<?xml version="1.0"')).toBe(true);
    expect(parts.get("[Content_Types].xml")).toContain('PartName="/xl/worksheets/sheet2.xml"');
    expect(parts.get("xl/_rels/workbook.xml.rels")).toContain(
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>',
    );
    expect(parts.get("xl/_rels/workbook.xml.rels")).toContain('Id="rId3"');
    expect(parts.get("xl/_rels/workbook.xml.rels")).toContain('Target="styles.xml"');
    expect(parts.get("xl/workbook.xml")).toContain('<sheet name="Clinics" sheetId="2" r:id="rId2"/>');
  });

  it("refuses a workbook without sheets", () => {
    expect(() => xlsx([])).toThrow(RangeError);
  });

  it("escapes strings, and they come back the same", () => {
    const text = `Smith & Sons <"Clinic"> 'A'`;
    const xml = oneSheet([[text]]);
    expect(xml).toContain("Smith &amp; Sons &lt;&quot;Clinic&quot;&gt; &apos;A&apos;");
    expect(texts(xml)).toEqual([text]);
    expect(texts(oneSheet([["&amp;"]]))).toEqual(["&amp;"]);
  });

  it("strips the control characters XML 1.0 forbids but keeps tab and line breaks", () => {
    const xml = oneSheet([["a\u0000b\u0008c\u000bd\u000ce\u001ff\tg\nh\ri", "lone \ud800surrogate"]]);
    expect(texts(xml)).toEqual(["abcdef\tg\nh\ri", "lone surrogate"]);
    expect(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(xml)).toBe(false);
  });

  it("writes numbers as numbers, makes the first row bold and leaves out empty cells", () => {
    const xml = oneSheet([
      ["Clinic", "Bookings"],
      [12, 2.5, null, -3, Number.NaN, Number.POSITIVE_INFINITY, "Kungsholmen"],
    ]);
    const found = Object.fromEntries(cells(xml));
    expect(Object.keys(found)).toEqual(["A1", "B1", "A2", "B2", "D2", "G2"]);
    expect(found.A1).toBe('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Clinic</t></is></c>');
    expect(found.A2).toBe('<c r="A2"><v>12</v></c>');
    expect(found.B2).toBe('<c r="B2"><v>2.5</v></c>');
    expect(found.D2).toBe('<c r="D2"><v>-3</v></c>');
    expect(found.G2).toBe('<c r="G2" t="inlineStr"><is><t xml:space="preserve">Kungsholmen</t></is></c>');
  });

  it("names the columns after Z with more letters", () => {
    const row = Array.from({ length: 703 }, (_, i) => i);
    const refs = new Map(
      cells(oneSheet([row])).map(([ref, xml]) => [Number(/<v>(\d+)<\/v>/.exec(xml)?.[1]), ref]),
    );
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map((i) => refs.get(i))).toEqual([
      "A1",
      "B1",
      "Z1",
      "AA1",
      "AB1",
      "AZ1",
      "BA1",
      "ZZ1",
      "AAA1",
    ]);
  });

  it("freezes the first row only when there are more rows", () => {
    const frozen =
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
    expect(oneSheet([["Clinic"], ["Kungsholmen"]])).toContain(frozen);
    expect(oneSheet([["Clinic"]])).not.toContain("<sheetViews>");
    expect(oneSheet([])).not.toContain("<sheetViews>");
  });

  it("sets the column widths it is given", () => {
    expect(oneSheet([["a", "b", "c"]], [30, 0, 12.5])).toContain(
      '<cols><col min="1" max="1" width="30" customWidth="1"/><col min="3" max="3" width="12.5" customWidth="1"/></cols>',
    );
    expect(oneSheet([["a"]], [1000])).toContain('width="255"');
    expect(oneSheet([["a"]])).not.toContain("<cols>");
  });

  it("replaces the characters Excel forbids in sheet names", () => {
    expect(sheetNames(["Q1/Q2", "[Draft]", "a:b*c?d\\e", "'Quoted'", "R&D"])).toEqual([
      "Q1 Q2",
      "Draft",
      "a b c d e",
      "Quoted",
      "R&D",
    ]);
    expect(unzip(xlsx([{ name: "R&D", rows: [] }])).get("xl/workbook.xml")).toContain('name="R&amp;D"');
    expect(sheetNames(["", "?"])).toEqual(["Sheet1", "Sheet2"]);
  });

  it("cuts long sheet names to 31 characters", () => {
    expect(sheetNames(["x".repeat(40)])).toEqual(["x".repeat(31)]);
  });

  it("makes duplicate sheet names unique, also when they differ only in case", () => {
    expect(sheetNames(["Clinics", "clinics", "Clinics", "Clinics 2"])).toEqual([
      "Clinics",
      "clinics 2",
      "Clinics 3",
      "Clinics 2 2",
    ]);
    const long = sheetNames(["y".repeat(40), "y".repeat(35), "y".repeat(31)]);
    expect(long).toEqual(["y".repeat(31), `${"y".repeat(29)} 2`, `${"y".repeat(29)} 3`]);
    for (const name of long) expect(name.length).toBeLessThanOrEqual(31);
  });

  it("gives the same bytes for the same input, with a fixed date in the zip", () => {
    const sheets: Sheet[] = [
      {
        name: "Summary",
        rows: [
          ["Created", "2026-12-12 10:00"],
          ["Bookings", 1234],
        ],
        widths: [20, 18],
      },
      {
        name: "Clinics",
        rows: [
          ["Clinic", "Bookings"],
          ["Kungsholmen", 87],
        ],
      },
    ];
    const file = xlsx(sheets);
    expect(xlsx(sheets)).toEqual(file);
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    expect(view.getUint16(10, true)).toBe(0);
    expect(view.getUint16(12, true)).toBe(((2026 - 1980) << 9) | (1 << 5) | 1);
  });
});
