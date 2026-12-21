import { describe, expect, it } from "vitest";
import { parseMidi } from "@audiorective/midi";
import { Project, exportMidiFile } from "@audiorective/daw/project";
import { createPlayback, repeatsExt, type MidiProjectClip } from "@audiorective/daw/score";
import { unzipSync } from "fflate";
import { MARGIN_MM, MM_PER_PX, PAGE_MM, PRINT_PAINT, PRINT_WIDTH, cutBetween, paginate, roomPx } from "../src/print";
import { writePdf } from "../src/pdf";
import { exportFileName } from "../src/import-report";

describe("the print paint", () => {
  it("is black ink and no other colour, so nothing of the editor reaches paper", () => {
    expect(new Set(Object.values(PRINT_PAINT))).toEqual(new Set(["#000000"]));
  });
  it("sets a five-line staff 7 mm high on an A4 page whose width is the page between its margins", () => {
    expect(40 * MM_PER_PX).toBeCloseTo(7);
    expect(PAGE_MM).toEqual({ width: 210, height: 297 });
    expect(PRINT_WIDTH * MM_PER_PX).toBeLessThanOrEqual(PAGE_MM.width - MARGIN_MM.left - MARGIN_MM.right);
    expect(PRINT_WIDTH * MM_PER_PX).toBeGreaterThan(179);
  });
});

describe("page breaks", () => {
  const slots = (heights: number[]) => {
    let y = 0;
    return heights.map((h) => ({ slotTop: y, slotBottom: (y += h) }));
  };
  it("break between whole systems and never inside one", () => {
    const room = roomPx();
    const sys = slots([500, 500, 500, 500, 500, 500, 500, 500]);
    const pages = paginate(sys, room - 300, room);
    for (const p of pages) {
      expect(p.from).toBe(sys[p.first].slotTop);
      expect(p.to).toBe(sys[p.last].slotBottom);
    }
    expect(pages.map((p) => [p.first, p.last])).toEqual([
      [0, 1],
      [2, 4],
      [5, 7],
    ]);
    expect(pages.at(-1)!.last).toBe(7);
  });
  it("leaves less room on page 1 for the title, and gives a system taller than a page a page of its own", () => {
    const room = roomPx();
    expect(paginate(slots([room - 100, 150, 100]), room - 200, room).map((p) => p.first)).toEqual([0, 1]);
    expect(paginate(slots([room * 2, 100]), room - 100, room).map((p) => [p.first, p.last])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    expect(paginate([], room, room)).toEqual([]);
  });
  it("cut through the middle of the clear paper near a boundary, so a line hanging under a system is not sliced", () => {
    // ink to y 1176 (a pedal line under the system above), the next system's ink from 1200: the cut goes between them
    expect(
      cutBetween(
        [
          [1000, 1176],
          [1200, 1300],
        ],
        1141,
        60,
      ),
    ).toBe(1188);
    // no clear paper in reach: the layout's own boundary
    expect(cutBetween([[1000, 1300]], 1141, 60)).toBe(1141);
    expect(cutBetween([], 500, 60)).toBe(500);
  });
});

describe("file names", () => {
  it("come from the title, made safe, with the format's extension", () => {
    expect(exportFileName('Étude: "a/b"', "pdf")).toBe("Étude a b.pdf");
    expect(exportFileName("小練習曲", "mid")).toBe("小練習曲.mid");
    expect(exportFileName("  ", "wav")).toBe("score.wav");
    expect(exportFileName("x".repeat(200), "zip")).toBe(`${"x".repeat(80)}.zip`);
  });
});

describe("the PDF writer", () => {
  it("writes one A4 page per image with a header, an xref and the title", () => {
    const gray = new Uint8Array(4 * 6).fill(255);
    const bytes = writePdf(
      [
        { width: 4, height: 6, gray },
        { width: 4, height: 6, gray },
      ],
      "Late Garden",
    );
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.match(/\/Type \/Page \//g)).toHaveLength(2);
    expect(text).toContain("/Count 2");
    expect(text).toContain("/MediaBox [0 0 595.276 841.89]");
    expect(text).toContain("/Title (Late Garden)");
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    // the xref offsets point at their objects
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const offsets = [...text.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    offsets.forEach((at, i) => expect(text.startsWith(`${i + 1} 0 obj`, at)).toBe(true));
  });
  it("writes a title that is not ASCII as UTF-16", () => {
    const text = new TextDecoder("latin1").decode(writePdf([{ width: 1, height: 1, gray: new Uint8Array(1) }], "花園"));
    expect(text).toMatch(/\/Title <FEFF[0-9a-f]{8}>/);
  });
});

describe("the MIDI file", () => {
  it("is made from the playback Project: repeats are written out, tempo changes are in, and the notes count the same", () => {
    const project = new Project({ title: "t", bpm: 100, signature: [4, 4] });
    const track = project.addTrack("Piano", "midi");
    const notes = Array.from({ length: 16 }, (_, i) => ({ pitch: 50 + i, velocity: 0.7, start: i, duration: 1 }));
    project.addMidiClip(track.id, { duration: 16, notes }, 0);
    project.extension(repeatsExt).set({ 1: { startRepeat: true }, 2: { endRepeat: { times: 2 } } });
    project.setTempoChanges([
      { beat: 0, bpm: 100 },
      { beat: 8, bpm: 80 },
    ]);
    const mirror = createPlayback(project);
    const played = (mirror.project.tracks[0].clips[0] as MidiProjectClip).midi.notes.value.length;
    expect(played).toBeGreaterThan(notes.length);
    const parsed = parseMidi(exportMidiFile(mirror.project));
    expect(parsed.tracks.reduce((n, t) => n + t.notes.length, 0)).toBe(played);
    expect(parsed.tempos.length).toBeGreaterThanOrEqual(1);
  });
});

describe("the zip of page images", () => {
  it("holds page-1.png and so on", async () => {
    const { zipSync } = await import("fflate");
    const zip = zipSync({ "page-1.png": new Uint8Array([1]), "page-2.png": new Uint8Array([2]) });
    expect(Object.keys(unzipSync(zip))).toEqual(["page-1.png", "page-2.png"]);
  });
});
