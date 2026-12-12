// Search Console's own export (Performance → Export → Download CSV) as report rows, for owners
// without a Google Cloud key (docs/adr/0038). Takes the zip or a bare Queries.csv.
// Headers and file names follow the owner's language, so columns are read by position:
// query, clicks, impressions, CTR, position.
import { unzipSync } from "fflate";
import type { Row } from "./client.ts";

export type ExportFileReason = "not-queries" | "pages";

const MESSAGES: Record<ExportFileReason, string> = {
  "not-queries":
    "That isn't a Search Console export. In Search Console open Performance, press Export, choose Download CSV, then choose the zip it downloads.",
  pages: "That's the Pages table. Choose the whole zip, or Queries.csv from it.",
};

export class ExportFileError extends Error {
  readonly reason: ExportFileReason;
  constructor(reason: ExportFileReason) {
    super(MESSAGES[reason]);
    this.name = "ExportFileError";
    this.reason = reason;
  }
}

/** RFC 4180: quoted fields may hold commas, quotes ("") and line breaks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

const whole = (s: string) => Number(s.replace(/\D/g, ""));

/** "7,5", "7.5", "1.234,5", "1,234.5" and "0,24 %" all read right. */
function decimal(s: string): number {
  let t = s.replace(/[%\s]/g, "");
  const comma = t.lastIndexOf(",");
  const dot = t.lastIndexOf(".");
  if (comma > dot) t = t.replace(/\./g, "").replace(",", ".");
  else t = t.replace(/,/g, "");
  return Number(t);
}

type Table = { name: string; rows: string[][] };

function asTable(name: string, bytes: Uint8Array): Table | null {
  const text = new TextDecoder("utf-8").decode(bytes); // drops a byte-order mark itself
  const [header, ...rows] = parseCsv(text);
  if (!header || header.length < 5) return null;
  const valid = rows.filter(
    (r) => r.length >= 5 && /\d/.test(r[1] ?? "") && /\d/.test(r[2] ?? "") && /\d/.test(r[4] ?? ""),
  );
  return { name, rows: valid };
}

const firstColumn = (t: Table) => t.rows.map((r) => r[0] ?? "");
const isPages = (t: Table) =>
  t.rows.length > 0 && firstColumn(t).every((v) => /^https?:\/\//i.test(v));
const isDates = (t: Table) =>
  t.rows.length > 0 && firstColumn(t).every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v));

function toRows(table: Table): Row[] {
  return table.rows.map((r) => {
    const position = decimal(r[4] ?? "");
    return {
      keys: [r[0] ?? ""],
      clicks: whole(r[1] ?? ""),
      impressions: whole(r[2] ?? ""),
      ctr: Number((decimal(r[3] ?? "") / 100).toFixed(6)),
      position: Number.isFinite(position) ? position : null,
    };
  });
}

function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;
}

export function readExport(bytes: Uint8Array, fileName: string): Row[] {
  if (!isZip(bytes)) {
    const table = asTable(fileName, bytes);
    if (!table) throw new ExportFileError("not-queries");
    // A new site's export: the header and no searches yet.
    if (!table.rows.length) return [];
    if (isPages(table)) throw new ExportFileError("pages");
    return toRows(table);
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new ExportFileError("not-queries");
  }
  const all = Object.entries(files)
    .filter(([name]) => name.toLowerCase().endsWith(".csv"))
    .map(([name, data]) => asTable(name, data))
    .filter((t): t is Table => t !== null);
  const tables = all.filter((t) => t.rows.length > 0 && !isPages(t) && !isDates(t));
  // English exports name it Queries.csv; translated ones don't, so then take the biggest table
  // that isn't pages or dates (queries far outnumber countries, devices and appearances).
  const named = tables.find((t) => /(^|\/)queries\.csv$/i.test(t.name));
  const chosen = named ?? tables.sort((a, b) => b.rows.length - a.rows.length)[0];
  if (!chosen) {
    // A new site's export: its tables are there, with no searches yet.
    if (all.length && all.every((t) => !t.rows.length)) return [];
    throw new ExportFileError("not-queries");
  }
  return toRows(chosen);
}
