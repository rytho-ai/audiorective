import { describe, expect, it } from "vitest";
import {
  ActivityLog,
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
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
  const unreachable = { state: "failed", reason: "unreachable" } as const;
  it("says each state, and waits for an agent that is not there yet instead of calling it an error", () => {
    expect(statusText({ state: "off", reason: null }, 7777)).toMatchObject({ label: "未連線", state: "off" });
    for (const status of [{ state: "connecting", reason: null } as const, unreachable]) {
      expect(statusText(status, 7790)).toMatchObject({ label: "等待你的 Agent", state: "connecting" });
      expect(statusText(status, 7790).detail).toContain("7790");
    }
    expect(statusText({ state: "failed", reason: "lost" }, 7777).detail).toContain("已經離開");
    const replaced = statusText({ state: "failed", reason: "replaced" }, 7777);
    expect(replaced).toMatchObject({ label: "連線失敗", state: "failed" });
    expect(replaced.detail).toContain("另一個頁面");
  });
  it("says what the agent did last once it is connected", () => {
    const connected = { state: "connected", reason: null } as const;
    expect(statusText(connected, 7777)).toMatchObject({ label: "已連線", state: "connected" });
    expect(statusText(connected, 7777, null, "讀樂譜").detail).toBe("剛才：讀樂譜");
  });
  it("says when the browser, not the agent, holds the connection back", () => {
    expect(statusText(unreachable, 7777, "prompt")).toMatchObject({ label: "等待你的 Agent", state: "connecting" });
    expect(statusText(unreachable, 7777, "prompt").detail).toContain("選「允許」");
    expect(statusText(unreachable, 7777, "denied")).toMatchObject({ label: "連線失敗", state: "failed" });
    expect(statusText(unreachable, 7777, "denied").detail).toContain("瀏覽器擋住了");
    // Another page took the relay: that is the reason, whatever the permission says.
    expect(statusText({ state: "failed", reason: "replaced" }, 7777, "prompt").detail).toContain("另一個頁面");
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
