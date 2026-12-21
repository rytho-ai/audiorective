import { describe, expect, it } from "vitest";
import {
  ActivityLog,
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  connectCommands,
  describeCall,
  loadSettings,
  measureRanges,
  saveSettings,
  statusText,
  toolWords,
  validPort,
} from "../src/external-agent";
import type { AgentCall } from "../src/agent-bridge";

const store = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[SETTINGS_KEY, initial]]);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
};

describe("settings", () => {
  it("round-trips", () => {
    const s = store();
    saveSettings({ on: true, port: 7790 }, s);
    expect(loadSettings(s)).toEqual({ on: true, port: 7790 });
  });
  it("falls back to the defaults for nothing, junk or a bad port", () => {
    expect(loadSettings(store())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(store("{nope"))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(store("null"))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(store(JSON.stringify({ on: "yes", port: 80 })))).toEqual({ on: false, port: 7777 });
    // a page that saved the old "source" field still loads
    expect(loadSettings(store(JSON.stringify({ source: "scripted", on: true, port: 7790 })))).toEqual({ on: true, port: 7790 });
  });
  it("keeps the agent off for a new visitor and on for one whose saved setting had it on", () => {
    expect(loadSettings(store()).on).toBe(false);
    expect(loadSettings(store(JSON.stringify({ on: true, port: 7777 }))).on).toBe(true);
  });
  it("survives a storage that throws, and no storage", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS, broken)).not.toThrow();
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });
  it("validates ports", () => {
    expect([7777, 1024, 65535].every(validPort)).toBe(true);
    expect([80, 65536, 7777.5, NaN, "7777"].some(validPort)).toBe(false);
  });
});

describe("status in plain words", () => {
  it("says each state and each reason", () => {
    expect(statusText({ state: "off", reason: null }, 7777).label).toBe("未連線");
    expect(statusText({ state: "connecting", reason: null }, 7777).label).toBe("連線中");
    expect(statusText({ state: "connected", reason: null }, 7777).label).toBe("已連線");
    const failed = (reason: "unreachable" | "lost" | "replaced") => statusText({ state: "failed", reason }, 7790);
    expect(failed("unreachable").label).toBe("連線失敗");
    expect(failed("unreachable").detail).toContain("7790");
    expect(failed("lost").detail).toContain("中斷");
    expect(failed("replaced").detail).toContain("另一個頁面");
  });
  it("puts the port in the connect commands", () => {
    const c = connectCommands(7790, "http://127.0.0.1:5431");
    expect(c.build).toBe("pnpm --filter @audiorective/mcp build");
    expect(c.register).toBe("claude mcp add staffroom -- node <repo 路徑>/packages/mcp/dist/cli.js --port 7790");
  });
  it("lets the relay accept a page that is not on this machine, and only then", () => {
    for (const local of ["http://localhost:5431", "http://127.0.0.1:8080", "http://[::1]:3000"])
      expect(connectCommands(7777, local).register).not.toContain("--allow-origin");
    expect(connectCommands(7777, "https://example.com").register).toMatch(/--port 7777 --allow-origin https:\/\/example\.com$/);
    expect(connectCommands(7777, "null").register).not.toContain("--allow-origin");
  });
});

const call = (over: Partial<AgentCall>): AgentCall => ({ at: 1, tool: "run_operation", summary: "score.read {}", ok: true, ...over });

describe("the activity log", () => {
  it("names tools and operations in words", () => {
    expect(toolWords(call({}))).toBe("讀樂譜");
    expect(toolWords(call({ summary: 'score.writeRange {"clipId":"c"}' }))).toBe("改寫小節");
    expect(toolWords(call({ tool: "propose_measures" }))).toBe("提議小節");
    expect(toolWords(call({ tool: "undo" }))).toBe("撤回自己的上一步");
    expect(toolWords(call({ summary: "score.new {}" }))).toBe("操作 score.new");
  });
  it("compresses measure numbers", () => {
    expect(measureRanges([3, 1, 2, 5, 5, 7, 8])).toBe("1–3、5、7–8");
    expect(measureRanges([])).toBe("");
  });
  it("says where an edit landed, or a proposal went", () => {
    const name = (id: string) => (id === "c1" ? "長笛" : "大提琴");
    const edit = describeCall(
      call({
        summary: 'score.writeRange {"from":8}',
        changed: { clipIds: ["c1"], addedNoteIds: ["a"], changedNoteIds: [], removedNoteIds: [], measures: [3, 4] },
      }),
      name,
    );
    expect(edit).toMatchObject({ title: "改寫小節", ok: true, outcome: "成功", where: "長笛 第 3–4 小節" });
    const prop = describeCall(call({ tool: "propose_measures", summary: "{}" }), name, [{ clipId: "c2", measures: [1, 2] }]);
    expect(prop.where).toBe("大提琴 第 1–2 小節（提議，還沒寫進譜）");
  });
  it("shows an error or a refusal as such", () => {
    expect(describeCall(call({ ok: false, error: "no such clip" }), () => "x")).toMatchObject({ ok: false, outcome: "no such clip" });
    expect(describeCall(call({ ok: false, refused: true, error: "Propose mode is on" }), () => "x").outcome).toBe("被擋下：Propose mode is on");
  });
  it("keeps only the newest entries, oldest first", () => {
    const log = new ActivityLog(3);
    for (let i = 1; i <= 5; i++) log.add({ at: i, title: String(i), summary: "", ok: true, outcome: "成功" });
    expect(log.entries.map((e) => e.at)).toEqual([3, 4, 5]);
    log.clear();
    expect(log.entries).toEqual([]);
  });
});
