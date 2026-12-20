import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { decodeXml, readMusicXmlFile } from "../src/mxl";
import { exportMusicXml, importMusicXml, MusicXmlError } from "@audiorective/score/musicxml";
import { doc, note, part } from "../../../packages/score/tests/musicxml-export-helpers";

const xml = exportMusicXml(doc({ title: "Zipped", parts: [part("P1", "Violin", "violin", [note("a", 60, 0, 1)])] }));
const container = (path: string) =>
  `<?xml version="1.0"?><container><rootfiles><rootfile full-path="${path}" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>`;

describe("reading a MusicXML file", () => {
  it("reads plain text, with or without a byte-order mark", () => {
    expect(readMusicXmlFile(strToU8(xml))).toBe(xml);
    expect(readMusicXmlFile(new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8(xml)]))).toBe(xml);
  });
  it("reads UTF-16", () => {
    const u16 = new Uint8Array(2 + xml.length * 2);
    u16.set([0xff, 0xfe]);
    for (let i = 0; i < xml.length; i++) {
      u16[2 + i * 2] = xml.charCodeAt(i) & 0xff;
      u16[3 + i * 2] = xml.charCodeAt(i) >> 8;
    }
    expect(decodeXml(u16)).toBe(xml);
  });
  it("opens a .mxl by the root file its container names", () => {
    const zip = zipSync({
      "META-INF/container.xml": strToU8(container("score/main.xml")),
      "score/other.xml": strToU8("<nope/>"),
      "score/main.xml": strToU8(xml),
    });
    expect(importMusicXml(readMusicXmlFile(zip)).doc.title).toBe("Zipped");
  });
  it("falls back to the first score file when the container is missing or points nowhere", () => {
    expect(readMusicXmlFile(zipSync({ "a.musicxml": strToU8(xml) }))).toBe(xml);
    expect(readMusicXmlFile(zipSync({ "META-INF/container.xml": strToU8(container("gone.xml")), "b.xml": strToU8(xml) }))).toBe(xml);
  });
  it("says what is wrong with an empty file, a broken zip and a zip without a score", () => {
    expect(() => readMusicXmlFile(new Uint8Array())).toThrow(MusicXmlError);
    expect(() => readMusicXmlFile(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))).toThrow(/cannot be unpacked/);
    expect(() => readMusicXmlFile(zipSync({ "readme.txt": strToU8("hi") }))).toThrow(/holds no MusicXML/);
  });
});
