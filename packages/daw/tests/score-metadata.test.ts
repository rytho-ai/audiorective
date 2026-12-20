/** App metadata in MusicXML: an app writes name/value fields on export and reads them back, by part, on import. */
import { builtinRegistry } from "@audiorective/score";
import { describe, expect, it } from "vitest";
import { Project } from "../src/project";
import { exportMusicXmlOperation, exportScore, importScore, midiClipsOf, partsExt, readParts, type ScoreEnv } from "../src/score";

const env = (): ScoreEnv => ({ registry: builtinRegistry(), beatsPerSecond: 2 });

function song() {
  const p = new Project({ title: "Piece", bpm: 120, signature: [4, 4] });
  for (const [name, instrument] of [
    ["Flute", "flute"],
    ["Piano", "piano"],
  ] as const) {
    const track = p.addTrack(name, "midi");
    p.addMidiClip(
      track.id,
      { duration: 4, notes: [{ id: `n-${name}`, pitch: instrument === "flute" ? 72 : 60, start: 0, duration: 1, velocity: 0.8 }] },
      0,
    );
    p.extension(partsExt).update((d) => void (d[track.id] = instrument));
  }
  p.clearHistory();
  return p;
}

describe("score metadata through MusicXML", () => {
  it("passes the writer the project and the file's part ids, and writes what it returns", () => {
    const p = song();
    let seen: string[] = [];
    const { xml } = exportScore(p, {
      metadata: (_, parts) => {
        seen = parts.map((q) => q.id);
        return { "test:first": parts[0].id, "test:second": "two" };
      },
    });
    expect(seen).toEqual(["P1", "P2"]);
    expect(xml).toContain('<miscellaneous-field name="test:first">P1</miscellaneous-field>');
    expect(exportScore(p).xml).not.toContain("miscellaneous");
  });

  it("hands the fields back on import with the tracks made for each part, and `{}` when the file has none", () => {
    const p = song();
    const xml = exportScore(p, { metadata: () => ({ "test:k": "v" }) }).xml;
    const q = new Project({ title: "blank", bpm: 100, signature: [4, 4] });
    let got: { metadata: Record<string, string>; parts: { id: string; trackId: string }[] } | undefined;
    importScore(q, xml, { env: env(), readMetadata: (_, file) => void (got = { metadata: { ...file.metadata }, parts: [...file.parts] }) });
    expect(got!.metadata).toEqual({ "test:k": "v" });
    expect(got!.parts.map((x) => x.id)).toEqual(["P1", "P2"]);
    expect(got!.parts.map((x) => x.trackId)).toEqual(readParts(q).map((x) => x.trackId));
    expect(midiClipsOf(q)).toHaveLength(2);
    importScore(q, exportScore(p).xml, {
      env: env(),
      readMetadata: (_, file) => void (got = { metadata: { ...file.metadata }, parts: [...file.parts] }),
    });
    expect(got!.metadata).toEqual({});
  });

  it("is written by the export operation when the app gives it a writer", () => {
    const p = song();
    p.operations.register(exportMusicXmlOperation({ metadata: () => ({ "test:op": "yes" }) }));
    expect(p.operations.call<string>("score.exportMusicXml", {})).toContain('name="test:op"');
  });
});
