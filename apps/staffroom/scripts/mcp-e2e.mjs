#!/usr/bin/env node
/**
 * End-to-end proof that an external agent can drive Staffroom over MCP, without an LLM:
 * the relay (packages/mcp/dist/cli.js, stdio) + the MCP SDK client + headless Chrome on tests/harness/index.html.
 * Needs `pnpm --filter @audiorective/mcp build` and Chrome (PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, default /usr/bin/google-chrome).
 */
import { createServer as createNetServer } from "node:net";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright";
import { createServer } from "vite";

const app = fileURLToPath(new URL("..", import.meta.url));
const relayCli = fileURLToPath(new URL("../../../packages/mcp/dist/cli.js", import.meta.url));
if (!existsSync(relayCli)) {
  console.error("Build the relay first: pnpm --filter @audiorective/mcp build");
  process.exit(2);
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createNetServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

let failed = 0;
async function step(name, run) {
  try {
    await run();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${error instanceof Error ? error.message : error}`);
  }
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

const relayPort = await freePort();
const vite = await createServer({ root: app, logLevel: "error", server: { host: "127.0.0.1", port: await freePort(), strictPort: false } });
await vite.listen();
const pageUrl = `http://127.0.0.1:${vite.config.server.port}/tests/harness/index.html?relay=ws://127.0.0.1:${relayPort}`;

const client = new Client({ name: "staffroom-e2e", version: "0.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [relayCli, "--port", String(relayPort)], stderr: "ignore" }));
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});

const text = (result) =>
  result.content
    .filter((c) => c.type === "text")
    .map((c) => c.text)
    .join("\n");
const call = async (name, args = {}) => {
  const result = await client.callTool({ name, arguments: args });
  return { isError: !!result.isError, text: text(result) };
};
const op = (name, args) => call("run_operation", { name, ...(args ? { args } : {}) });

try {
  const page = await browser.newPage({ locale: "zh-TW" });
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.harness?.status().state === "connected", null, { timeout: 15000 });
  const h = (fn, arg) => page.evaluate(fn, arg);
  let flute = "";

  await step("page connects to the relay", async () => expect((await h(() => window.harness.status())).state === "connected", "not connected"));

  await step("tools/list shows the score tools (and no audio-rendering ones)", async () => {
    const names = (await client.listTools()).tools.map((t) => t.name);
    console.log(`      ${names.join(", ")}`);
    for (const n of [
      "score_guide",
      "score_status",
      "read_project",
      "apply_edits",
      "undo",
      "select",
      "run_operation",
      "export_midi",
      "propose_measures",
    ])
      expect(names.includes(n), `missing ${n}`);
    for (const n of ["listen", "export_stems", "save_as"]) expect(!names.includes(n), `${n} should not be served`);
  });

  await step("every tool description is short enough for a client that cuts long ones", async () => {
    const tools = (await client.listTools()).tools;
    const long = tools.filter((t) => (t.description ?? "").length > 600).map((t) => `${t.name} (${t.description.length})`);
    expect(long.length === 0, `too long: ${long.join(", ")}`);
  });

  await step("score_guide returns the guide and says to use score_status for the mode", async () => {
    const r = await call("score_guide");
    expect(
      !r.isError && r.text.includes("Mode now: live") && r.text.includes("score_status") && r.text.includes("score.writeRange"),
      r.text.slice(0, 200),
    );
  });

  await step("score_status answers in a few lines: mode, nothing pending, the parts", async () => {
    const r = await call("score_status");
    const s = JSON.parse(r.text);
    expect(!r.isError && r.text.length < 500, r.text);
    expect(s.mode === "live" && s.pending.length === 0 && s.lastProposal === null, r.text);
    expect(/^0 長笛 flute clip\d+; 1 /.test(s.parts), s.parts);
  });

  await step("a wrong mark call answers with the accepted data and an example, and the new operations work", async () => {
    const bad = await op("score.setMark", { mark: "hairpin", range: { from: "x", to: "y" }, data: { type: "crescendo" } });
    expect(
      bad.isError &&
        bad.text.includes("unknown property") &&
        bad.text.includes("direction (one of crescendo, diminuendo; required)") &&
        bad.text.includes("Example:"),
      bad.text,
    );
    const badKey = await op("score.setKey", { fifths: 12 });
    expect(badKey.isError && badKey.text.includes("Example args"), badKey.text);
    const tempo = await op("score.setTempo", {
      changes: [
        { measure: 1, bpm: 90 },
        { measure: 3, bpm: 70 },
      ],
    });
    expect(!tempo.isError && tempo.text.includes('"measure": 3'), tempo.text);
    const count = await op("score.setMeasureCount", { count: 10 });
    expect(!count.isError && count.text.includes('"measures": 10'), count.text);
    const read = await op("score.read");
    expect(read.text.includes("Score: 10 measures") && read.text.includes("Tempo: 90 bpm. Changes: 70 at m3"), read.text.slice(0, 300));
    const badVoice = await op("score.setVoice", { voices: { nope: 2 } });
    expect(badVoice.isError && badVoice.text.includes("example:"), badVoice.text);
    const undo = await op("score.setMeasureCount", { count: 8 });
    expect(!undo.isError, undo.text);
  });

  await step("score.read returns the score as text", async () => {
    const r = await op("score.read");
    expect(!r.isError, r.text);
    flute = await h(() => window.harness.flute());
    expect(r.text.includes("Score: 8 measures") && r.text.includes(flute), "score text lacks the header or the flute clip");
  });

  await step("a person's tempo edit, then the agent writes measure 3 (live) and reads it back", async () => {
    await h(() => window.harness.personSetsTempo(100));
    const w = await op("score.writeRange", { clipId: flute, from: 8, to: 12, notes: [{ pitch: 72, start: 8, duration: 4 }] });
    expect(!w.isError && w.text.includes('"applied"'), w.text);
    const notes = await h((id) => window.harness.notesIn(id, 8, 12), flute);
    expect(notes.length === 1 && notes[0].pitch === 72 && notes[0].duration === 4, JSON.stringify(notes));
    const back = await op("score.read", { clipId: flute });
    expect(/C5 w/.test(back.text), "C5 w not in the read-back");
    const log = await h(() =>
      window.harness
        .calls()
        .filter((c) => c.changed)
        .map((c) => c.changed.measures),
    );
    expect(JSON.stringify(log) === "[[3]]", `activity log measures: ${JSON.stringify(log)}`);
  });

  let versionBefore = "";
  await step("switch to propose: the same write is refused and the score is unchanged", async () => {
    await h(() => window.harness.setMode("propose"));
    versionBefore = await h(() => window.harness.version());
    const w = await op("score.writeRange", { clipId: flute, from: 12, to: 16, notes: [{ pitch: 74, start: 12, duration: 4 }] });
    expect(w.isError && w.text.includes("propose_measures") && w.text.includes("score_status"), w.text);
    expect((await h(() => window.harness.version())) === versionBefore, "version moved");
    expect(JSON.parse((await call("score_status")).text).mode === "propose", "score_status does not show propose");
    const r = await op("score.read");
    expect(!r.isError, "score.read must still work in propose mode");
  });

  await step("apply_edits and undo are refused in propose mode", async () => {
    const a = await call("apply_edits", { expectedVersion: versionBefore, label: "x", ops: [{ type: "setMarkers", markers: [] }] });
    const u = await call("undo");
    expect(a.isError && u.isError && a.text.includes("propose_measures") && u.text.includes("propose_measures"), `${a.text} | ${u.text}`);
    expect((await h(() => window.harness.version())) === versionBefore, "version moved");
  });

  await step("propose_measures reaches the sink; a note outside its measure is rejected", async () => {
    const bad = await call("propose_measures", { part: 0, reason: "r", measures: [{ measure: 4, notes: [{ pitch: 60, start: 3, duration: 2 }] }] });
    expect(bad.isError && bad.text.includes("across the barline"), bad.text);
    const badVoice = await call("propose_measures", {
      part: 0,
      reason: "r",
      measures: [{ measure: 4, notes: [{ pitch: 60, start: 0, duration: 1, voice: 3 }] }],
    });
    expect(badVoice.isError && badVoice.text.includes('"voice" must be 1'), badVoice.text);
    const ok = await call("propose_measures", {
      part: 0,
      reason: "Stepwise rise into the cadence.",
      measures: [
        {
          measure: 4,
          notes: [
            { pitch: 74, start: 0, duration: 2, voice: 2 },
            { pitch: 76, start: 2, duration: 2 },
          ],
        },
      ],
    });
    expect(!ok.isError && ok.text.includes('"proposed"') && ok.text.includes("score_status"), ok.text);
    const sent = await h(() => window.harness.proposals());
    expect(
      sent.length === 1 &&
        sent[0].clipId === flute &&
        sent[0].measureIndex === 3 &&
        sent[0].notes[1].start === 14 &&
        sent[0].notes[0].voice === 2 &&
        sent[0].notes[1].voice === undefined,
      JSON.stringify(sent),
    );
    expect((await h(() => window.harness.version())) === versionBefore, "the proposal changed the score");
  });

  await step("score_status shows the proposal waiting, then what the person did with it", async () => {
    const waiting = JSON.parse((await call("score_status")).text);
    expect(JSON.stringify(waiting.pending) === '[{"part":0,"measures":[4]}]' && waiting.lastProposal === null, JSON.stringify(waiting));
    await h(() => window.harness.personAnswers(3, "accepted"));
    const after = JSON.parse((await call("score_status")).text);
    expect(after.pending.length === 0 && JSON.stringify(after.lastProposal) === '[{"part":0,"accepted":[4]}]', JSON.stringify(after));
    expect(JSON.parse((await call("score_status")).text).lastProposal === null, "the outcome is reported once");
  });

  await step("back to live: undo takes back the agent's write and keeps the person's tempo", async () => {
    await h(() => window.harness.setMode("live"));
    const u = await call("undo");
    expect(!u.isError && u.text.includes('"applied"'), u.text);
    const notes = await h((id) => window.harness.notesIn(id, 8, 12), flute);
    expect(!notes.some((n) => n.pitch === 72 && n.duration === 4), `agent's note still there: ${JSON.stringify(notes)}`);
    expect((await h(() => window.harness.bpm())) === 100, "the person's tempo edit was undone");
  });

  await step("score.writeDrumPattern writes a drum part through the relay, reads back as kit pieces, and undo takes it back", async () => {
    expect(!(await call("score_guide")).isError, "score_guide failed");
    const notDrums = await op("score.writeDrumPattern", { clipId: flute, fromMeasure: 1, pattern: "hh: xxxxxxxx" });
    expect(notDrums.isError && notDrums.text.includes("not a drum part"), `a pitched part should be refused: ${notDrums.text.slice(0, 200)}`);
    const drums = await h(() => window.harness.personMakesDrums());
    const count = () => h((id) => window.harness.notesIn(id, 0, 64).length, drums);
    expect((await count()) === 0, "the drum part should start empty");
    const fluteBefore = await h((id) => window.harness.notesIn(id, 0, 64).length, flute);
    const r = await op("score.writeDrumPattern", {
      clipId: drums,
      fromMeasure: 1,
      pattern: "hh: xxxxxxxx | sd: ..x...x. | bd: x...x...",
      repeat: 2,
    });
    expect(!r.isError && r.text.includes('"applied"') && r.text.includes('"to": 2'), r.text);
    expect((await count()) === 24, `expected 24 hits, got ${await count()}`);
    const plain = (await op("score.read", { clipId: drums })).text.replace(/ @[\w,-]+/g, "");
    expect(plain.includes("m1 up: hh e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e"), `the read-back does not name the pieces:\n${plain}`);
    expect(plain.includes("m2 down: bd q | r q | bd q | r q"), "second bar missing");
    const tooLong = await op("score.writeDrumPattern", { clipId: drums, fromMeasure: 8, pattern: "hh: xxxxxxxx | sd: ..x...x.", repeat: 2 });
    expect(tooLong.isError && tooLong.text.includes("score ends"), tooLong.text.slice(0, 200));
    const u = await call("undo");
    expect(!u.isError && u.text.includes('"applied"'), u.text);
    expect((await count()) === 0, "undo did not take the drum pattern back");
    expect((await h((id) => window.harness.notesIn(id, 0, 64).length, flute)) === fluteBefore, "the flute changed");
  });
} finally {
  await browser.close().catch(() => {});
  await client.close().catch(() => {});
  await vite.close().catch(() => {});
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
