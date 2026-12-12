import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { ExportFileError, readExport } from "./csv.ts";

const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(import.meta.dirname, "fixtures", name)));

const reason = (bytes: Uint8Array, name: string) => {
  try {
    readExport(bytes, name);
  } catch (error) {
    if (error instanceof ExportFileError) return error.reason;
    throw error;
  }
  return "accepted";
};

describe("readExport", () => {
  it("reads an english export", () => {
    const rows = readExport(fixture("Queries.en.csv"), "Queries.csv");
    expect(rows).toHaveLength(5);
    expect(rows[1]).toEqual({
      keys: ["envelope budgeting"],
      clicks: 20,
      impressions: 1000,
      ctr: 0.02,
      position: 2.1,
    });
  });

  it("reads quoted queries with commas", () => {
    const rows = readExport(fixture("Queries.en.csv"), "Queries.csv");
    expect(rows[2]?.keys).toEqual(["budget app, for couples"]);
  });

  it("reads german headers and decimal commas", () => {
    const rows = readExport(fixture("Queries.de.csv"), "Suchanfragen.csv");
    expect(rows[0]).toEqual({
      keys: ["haushaltsbuch app"],
      clicks: 3,
      impressions: 1234,
      ctr: 0.0024,
      position: 7.5,
    });
    expect(rows[1]?.keys).toEqual(["budget, monatlich"]);
  });

  it("picks Queries.csv from the zip", () => {
    const rows = readExport(fixture("export.zip"), "export.zip");
    expect(rows.map((r) => r.keys[0])).toContain("envelope budgeting");
  });

  it("finds the queries table in a zip whose file names are translated", () => {
    const zip = zipSync({
      "Suchanfragen.csv": fixture("Queries.de.csv"),
      "Seiten.csv": fixture("Pages.csv"),
      "Länder.csv": strToU8('Land,Klicks,Impressionen,CTR,Position\nDeutschland,1,2,"50 %",3\n'),
      "Geräte.csv": strToU8('Gerät,Klicks,Impressionen,CTR,Position\nMobilgerät,1,2,"50 %",3\n'),
      "Datumsangaben.csv": strToU8(
        'Datum,Klicks,Impressionen,CTR,Position\n2026-11-01,1,2,"50 %",3\n',
      ),
    });
    const rows = readExport(zip, "export.zip");
    expect(rows[0]?.keys).toEqual(["haushaltsbuch app"]);
  });

  it("reads a new site's export with no searches yet as no rows (review: empty export)", () => {
    const header = strToU8("Top queries,Clicks,Impressions,CTR,Position\n");
    expect(readExport(header, "Queries.csv")).toEqual([]);
    expect(
      readExport(
        zipSync({
          "Queries.csv": header,
          "Pages.csv": strToU8("Top pages,Clicks,Impressions,CTR,Position\n"),
        }),
        "export.zip",
      ),
    ).toEqual([]);
  });

  it("refuses Pages.csv alone", () => {
    expect(reason(fixture("Pages.csv"), "Pages.csv")).toBe("pages");
  });

  it("refuses files that aren't an export", () => {
    expect(reason(strToU8("hello"), "notes.csv")).toBe("not-queries");

    expect(reason(zipSync({ "a.txt": strToU8("x") }), "x.zip")).toBe("not-queries");
    expect(reason(new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]), "broken.zip")).toBe("not-queries");
  });
});
