import { describe, expect, it } from "vitest";
import { droppedLabel, exportFileName, summarizeDropped } from "../src/import-report";

describe("the import report", () => {
  it("adds up the same kind across parts and sorts by count", () => {
    const rows = summarizeDropped([
      { what: "grace note", where: "part P1", count: 2 },
      { what: "beaming", where: "part P1", count: 5 },
      { what: "grace note", where: "part P2", count: 3 },
    ]);
    expect(rows.map((r) => [r.raw, r.count])).toEqual([
      ["beaming", 5],
      ["grace note", 5],
    ]);
    expect(rows.find((r) => r.raw === "grace note")!.label).toBe("裝飾音");
  });
  it("gives nothing for nothing dropped", () => {
    expect(summarizeDropped([])).toEqual([]);
  });
  it("labels the kinds with a pattern and keeps a kind it does not know as it is", () => {
    expect(droppedLabel("dynamic sf (kept as f)")).toBe("力度 sf（改用 f）");
    expect(droppedLabel("ornament turn")).toBe("裝飾音記號（turn）");
    expect(droppedLabel("guitar technique slide on a part without a tab staff")).toBe("沒有六線譜的聲部上的吉他技巧（slide）");
    expect(droppedLabel("something new")).toBe("something new");
  });
  it("names the export after the title and keeps it a safe file name", () => {
    expect(exportFileName("小練習曲")).toBe("小練習曲.musicxml");
    expect(exportFileName("小練習曲", "mid")).toBe("小練習曲.mid");
    expect(exportFileName("", "wav")).toBe("score.wav");
    expect(exportFileName('a/b:c*"d"')).toBe("a b c d.musicxml");
    expect(exportFileName("  ")).toBe("score.musicxml");
    expect(exportFileName("...hidden")).toBe("hidden.musicxml");
  });
});
