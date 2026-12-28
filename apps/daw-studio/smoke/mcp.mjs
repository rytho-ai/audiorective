// External agent over MCP: the 設定 toggle opens the bridge to the local @audiorective/mcp relay; a real MCP client (the official SDK, over
// stdio, exactly how Claude Code / Codex talk to the relay) lists and calls the studio's tools; the page changes under the assistant's id.
//  - UI: 設定 > 外部 agent（MCP）: toggle, port, status (未連線 / 等待你的 agent / 已連線 / 連線失敗), copyable commands, top-bar chip
//  - tools: the library's tools + add_comment / reply_comment / resolve_comment / list_comments; edits are one Undo step each, authored Assistant
//  - listen reports truePeakDbTP; analyze_beats finds the tempo of a rendered drum loop (needs the small model, else that step is skipped)
//  - turning the toggle off disconnects
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assert, run, studioRoot } from "./lib.mjs";

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page, name) => SHOTS && (await page.screenshot({ path: `${SHOTS}/mcp-${name}.png` }).catch(() => undefined));
const relayCli = resolve(dirname(fileURLToPath(import.meta.url)), "../../../packages/mcp/dist/cli.js");
const freePort = () =>
  new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });
const BEAT_MODEL = resolve(studioRoot, "public/models/beat_this_small0.onnx");
const parse = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);

await run("mcp", async ({ newStudio, errors }) => {
  const port = await freePort();
  const page = await newStudio();
  const status = () => page.locator('[data-role="mcp-status"]').getAttribute("data-state");
  const waitState = (state, timeout = 20_000) =>
    page.waitForFunction((s) => document.querySelector('[data-role="mcp-status"]')?.dataset.state === s, state, { timeout });

  // ---- the top bar's "connect agent" opens the settings at the agent section, also when they are open somewhere else
  const chip = page.locator('[data-role="mcp-chip"]');
  assert.equal(await chip.innerText(), "連接 agent");
  const atSection = () =>
    page.waitForFunction(() => {
      const body = document.querySelector('[data-role="settings-body"]');
      const start = document.querySelector('[data-role="mcp-start"]');
      if (!body || !start) return false;
      const [b, s] = [body.getBoundingClientRect(), start.getBoundingClientRect()];
      return s.top >= b.top && s.bottom <= b.bottom && b.right <= innerWidth + 1;
    });
  await chip.click();
  await atSection();
  await page.locator('[data-nav="general"]').click();
  await chip.click();
  await atSection();
  await shot(page, "00-connect");

  // ---- the settings section: off by default, commands follow the port, nothing connects
  assert.equal(await page.evaluate(() => window.app.settings.mcpEnabled.value), false, "off by default");
  assert.equal(await page.evaluate(() => window.app.settings.mcpPort.value), 7777);
  assert.equal(await status(), "off");
  assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "未連線");
  assert.equal(await page.locator('[data-setting="mcp-port"]').isVisible(), false, "the port and the commands start under Advanced");
  await page.locator('[data-role="mcp-advanced"] > summary').click();
  assert.match(
    await page.locator('[data-role="mcp-cmd-claude"]').innerText(),
    /^claude mcp add daw-studio -- npx -y @audiorective\/mcp@next --port 7777$/,
  );
  const port_ = page.locator('[data-setting="mcp-port"]');
  await port_.fill(String(port));
  await port_.press("Enter");
  assert.match(await page.locator('[data-role="mcp-cmd-claude"]').innerText(), new RegExp(`--port ${port}$`));
  assert.match(await page.locator('[data-role="mcp-cmd-codex"]').innerText(), new RegExp(`^codex mcp add daw-studio -- npx .* --port ${port}$`));
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin })
    .catch(() => undefined);
  await page.locator('[data-role="mcp-copy-claude"]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
  if (copied !== null) assert.match(copied, /^claude mcp add daw-studio -- npx /, "the copy button copies the exact command");
  assert.equal(await chip.getAttribute("data-connected"), "false", "the top bar shows no agent while off");

  // ---- 複製並連線: one click copies the line that starts the agent and lets it in; with no relay yet the page waits, which is no failure
  await page.locator('[data-seg="mcp-agent"] [data-value="codex"]').click();
  assert.match(await page.locator('[data-role="mcp-start-cmd"]').innerText(), /^codex -c /);
  await page.locator('[data-seg="mcp-agent"] [data-value="claude"]').click();
  await page.locator('[data-role="mcp-start"]').click();
  const line = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
  if (line !== null) {
    assert.ok(line.startsWith("claude '") && line.includes(`"--port","${port}"`), line);
    assert.equal(line, await page.locator('[data-role="mcp-start-cmd"]').textContent());
  }
  await page.waitForFunction(() => window.app.settings.mcpEnabled.value === true);
  await waitState("connecting");
  assert.match(await page.locator('[data-role="mcp-reason"]').innerText(), /終端機/);
  assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "等待你的 agent");
  await shot(page, "01-waiting");

  // ---- the relay starts (an MCP client spawns it over stdio, like Claude Code would): the page connects by itself
  const client = new Client({ name: "studio-smoke", version: "0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [relayCli, "--port", String(port), "--wait-ms", "15000"] });
  await client.connect(transport);
  try {
    await waitState("connected", 30_000);
    assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "已連線");
    assert.equal(await page.locator('[data-role="mcp-start"]').isVisible(), false, "nothing left to paste once connected");
    assert.equal(await chip.innerText(), "外部 agent", "the top bar shows the connected agent");
    assert.equal(await chip.getAttribute("data-connected"), "true");
    await shot(page, "02-connected");

    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of [
      "read_project",
      "apply_edits",
      "listen",
      "undo",
      "select",
      "add_comment",
      "reply_comment",
      "resolve_comment",
      "list_comments",
      "analyze_beats",
      "set_skin",
      "session_status",
      "timeline_to_scenes",
      "session_launch",
      "session_stop",
      "transport",
    ])
      assert.ok(names.includes(n), `tools/list has ${n}: ${names.join(", ")}`);
    console.log(`tools: ${names.length} (${names.join(", ")})`);

    // ---- read, then a small edit: one Undo step under the assistant's id, logged
    const read = await client.callTool({ name: "read_project", arguments: {} });
    assert.ok(read.content[0].text.includes("Bass"), "read_project shows the open song");
    assert.match(await page.locator('[data-role="mcp-reason"]').innerText(), /read_project/, "the panel says what the agent did last");
    const info = await page.evaluate(() => {
      const p = window.app.project;
      const t = p.tracks.find((x) => x.name === "Bass");
      return { id: t.id, volume: t.volume, version: p.cells.version.value, undoLabel: p.cells.history.value.undo };
    });
    const edit = parse(
      await client.callTool({
        name: "apply_edits",
        arguments: {
          expectedVersion: info.version,
          label: "Bass a little quieter",
          ops: [{ type: "setTrackVolume", trackId: info.id, volume: 0.5 }],
        },
      }),
    );
    assert.equal(edit.status, "applied");
    const after = await page.evaluate((id) => window.app.project.tracks.find((x) => x.id === id).volume, info.id);
    assert.equal(after, 0.5, "the page changed");
    assert.match(await page.evaluate(() => window.app.project.cells.history.value.undo), /Bass a little quieter/);

    // ---- the studio's playing and skin tools answer through the relay
    const session = parse(await client.callTool({ name: "session_status", arguments: {} }));
    assert.equal(session.status, "read");
    assert.equal(session.transport, "stopped");
    assert.ok(session.tracks.length > 0);
    assert.equal(parse(await client.callTool({ name: "set_skin", arguments: { skin: "gold" } })).status, "applied");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "gold");

    // ---- comments: add (bar), reply, resolve, list; one undo step each, authored Assistant, violet
    const added = parse(
      await client.callTool({ name: "add_comment", arguments: { bar: 17, trackId: info.id, text: "the bass and the kick clash here" } }),
    );
    assert.equal(added.status, "applied");
    assert.equal(added.comment.startBeat, 64, "bar 17 of 4/4 is beat 64");
    assert.equal(added.comment.author, "Assistant");
    const song = parse(await client.callTool({ name: "add_comment", arguments: { startBeat: 8, endBeat: 16, text: "a whole-song remark" } }));
    const id = added.comment.id;
    const replied = parse(await client.callTool({ name: "reply_comment", arguments: { id, text: "maybe sidechain it" } }));
    assert.deepEqual(
      replied.comment.replies.map((r) => [r.author, r.text]),
      [["Assistant", "maybe sidechain it"]],
    );
    assert.equal(parse(await client.callTool({ name: "resolve_comment", arguments: { id, resolved: true } })).comment.resolved, true);
    assert.equal(parse(await client.callTool({ name: "list_comments", arguments: { resolved: false } })).count, 1);
    assert.equal(parse(await client.callTool({ name: "list_comments", arguments: { trackId: info.id } })).comments[0].replies.length, 1);
    for (const bad of [
      { name: "add_comment", arguments: { text: "x" } },
      { name: "add_comment", arguments: { bar: 0, text: "x" } },
      { name: "add_comment", arguments: { bar: 2, endBar: 1, text: "x" } },
      { name: "add_comment", arguments: { bar: 2, trackId: "nope", text: "x" } },
      { name: "reply_comment", arguments: { id: "nope", text: "x" } },
      { name: "resolve_comment", arguments: { id, resolved: "yes" } },
    ]) {
      const r = await client.callTool(bad);
      assert.equal(r.isError, true, `${bad.name} ${JSON.stringify(bad.arguments)} is refused`);
    }
    const stored = await page.evaluate(async () => {
      const m = await import("/src/views/comments/model.ts");
      return JSON.parse(JSON.stringify(m.allComments(window.app.project)));
    });
    const mine = stored.filter((c) => c.author === "Assistant");
    assert.equal(mine.length, 2);
    assert.equal(stored.find((c) => c.id === id).resolved, true);
    await page.locator('[data-role="comment-panel-toggle"]').click();
    await page.locator('[data-comment-item][data-author="Assistant"]').first().waitFor();
    await page.waitForFunction(() => document.querySelector(".cm-pin.agent"));
    const violet = await page.evaluate(() => {
      const probe = document.createElement("i");
      probe.style.color = "var(--agent)";
      document.body.append(probe);
      const agent = getComputedStyle(probe).color;
      probe.remove();
      return { agent, pin: getComputedStyle(document.querySelector(".cm-pin.agent")).backgroundColor };
    });
    assert.equal(violet.pin, violet.agent, "the agent's comment renders in --agent (violet)");
    await shot(page, "03-comments");

    // ---- every call is in the activity log, as the assistant
    const logged = await page.evaluate(async () => (await import("/src/views/assistant/agent.ts")).agentLog.map((e) => e.tool));
    for (const n of ["read_project", "apply_edits", "set_skin", "add_comment", "reply_comment", "resolve_comment", "list_comments"])
      assert.ok(logged.includes(n), `activity log has ${n}: ${logged.join(", ")}`);
    // an agent that plays along asks for the status every few seconds: it would push the edits out of the log
    assert.ok(!logged.includes("session_status"));

    // ---- listen reports true peak next to the sample peak
    const heard = parse(await client.callTool({ name: "listen", arguments: { range: { startBeat: 8, endBeat: 12 } } }));
    assert.equal(heard.status, "rendered");
    assert.equal(typeof heard.truePeakDbTP, "number", "truePeakDbTP is present");
    assert.ok(heard.truePeakDbTP >= heard.peakDbFS - 0.01, `true peak ${heard.truePeakDbTP} >= sample peak ${heard.peakDbFS}`);
    console.log(`listen: peak ${heard.peakDbFS} dBFS, true peak ${heard.truePeakDbTP} dBTP, ${heard.loudnessLUFS} LUFS`);

    // ---- analyze_beats: a rendered 100 BPM drum loop; the grid is saved as one Undo step by the assistant
    const clipId = await page.evaluate(async () => {
      const rate = 44100;
      const seconds = 24;
      const ctx = new OfflineAudioContext(1, rate * seconds, rate);
      const noise = ctx.createBuffer(1, rate, rate);
      const n = noise.getChannelData(0);
      let state = 7;
      for (let i = 0; i < n.length; i++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        n[i] = state / 2147483648 - 1;
      }
      const env = (at, len, level) => {
        const g = ctx.createGain();
        g.gain.setValueAtTime(level, at);
        g.gain.exponentialRampToValueAtTime(0.001, at + len);
        g.connect(ctx.destination);
        return g;
      };
      const beat = 60 / 100;
      for (let k = 0; 0.5 + k * beat < seconds - 0.5; k++) {
        const at = 0.5 + k * beat;
        const o = ctx.createOscillator();
        o.frequency.setValueAtTime(150, at);
        o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
        o.connect(env(at, 0.28, 0.9));
        o.start(at);
        o.stop(at + 0.3);
        for (const [type, hz, len, level, on] of [
          ["bandpass", 1800, 0.18, 0.8, k % 2 === 1],
          ["highpass", 7000, 0.04, 0.3, true],
        ]) {
          if (!on) continue;
          const s = ctx.createBufferSource();
          s.buffer = noise;
          const f = ctx.createBiquadFilter();
          f.type = type;
          f.frequency.value = hz;
          s.connect(f).connect(env(at, len, level));
          s.start(at);
          s.stop(at + len + 0.05);
        }
      }
      const loop = (await ctx.startRendering()).getChannelData(0);
      const track = window.app.project.addTrack("Loop 100", "audio");
      return window.app.project.addAudioClip(track.id, { sampleRate: rate, channels: [loop] }, 0).id;
    });
    const refused = [{ clipId: "nope" }, { clipId: info.id }, { clipId, save: "yes" }, { clipId, extra: 1 }];
    for (const args of refused)
      assert.equal(
        (await client.callTool({ name: "analyze_beats", arguments: args })).isError,
        true,
        `analyze_beats ${JSON.stringify(args)} is refused`,
      );
    const midiClip = await page.evaluate(() => window.app.project.tracks.flatMap((t) => t.clips).find((c) => c.kind === "midi")?.id ?? null);
    if (midiClip) {
      const r = await client.callTool({ name: "analyze_beats", arguments: { clipId: midiClip } });
      assert.equal(r.isError, true, "a MIDI clip is refused");
      assert.match(r.content[0].text, /needs an audio clip/);
    }
    if (!existsSync(BEAT_MODEL)) {
      const r = await client.callTool({ name: "analyze_beats", arguments: { clipId } });
      assert.equal(r.isError, true, "without the model analyze_beats says so");
      assert.match(r.content[0].text, /beat model is missing/);
      console.log(
        "SKIP analyze_beats tempo: no model at apps/daw-studio/public/models/beat_this_small0.onnx (the pinned small0 of huggingface.co/openmirlab/beat-this-onnx, see public/models/NOTICES.md)",
      );
    } else {
      const before = await page.evaluate(() => window.app.project.cells.history.value.undo);
      const beats = parse(await client.callTool({ name: "analyze_beats", arguments: { clipId } }));
      assert.equal(beats.status, "analyzed");
      assert.ok(Math.abs(beats.bpm - 100) / 100 <= 0.01, `analyze_beats bpm ${beats.bpm} is within 1% of 100`);
      assert.equal(beats.confidence, "confident");
      assert.ok(beats.beatCount > 30 && beats.downbeatCount > 5, `beats ${beats.beatCount}, downbeats ${beats.downbeatCount}`);
      assert.equal(beats.firstBeats.length, 8);
      assert.equal(beats.saved, true, "a clip with no grid gets it saved");
      assert.equal(beats.warped, true, "a confident grid that is saved also warps the clip");
      assert.equal(beats.warpSkipped, undefined);
      const warpState = (id) =>
        page.evaluate((id) => {
          const c = window.app.project.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
          return { markers: c.warp?.markers.length ?? 0, undo: window.app.project.cells.history.value.undo };
        }, id);
      const warpedNow = await warpState(clipId);
      assert.ok(warpedNow.markers >= 2, `the clip carries the warp markers (${warpedNow.markers})`);
      assert.ok(beats.tempoCandidates.length >= 1);
      const stored = await page.evaluate(async (id) => {
        const { beatGridsExtension } = await import("/src/views/wave/beat-grid.ts");
        const g = window.app.project.extension(beatGridsExtension).value.clips[id];
        return g ? { beats: g.beats.length, undo: window.app.project.cells.history.value.undo } : null;
      }, clipId);
      assert.equal(stored?.beats, beats.beatCount, "the page holds the saved grid");
      assert.notEqual(stored.undo, before, "saving is an Undo step");
      const again = parse(await client.callTool({ name: "analyze_beats", arguments: { clipId } }));
      assert.equal(again.saved, false, "a clip that has a grid is not overwritten unless save is true");
      assert.equal(again.existingGrid, true);
      assert.equal(again.cached, true, "the second run comes from the cache");
      const dry = parse(await client.callTool({ name: "analyze_beats", arguments: { clipId, save: false } }));
      assert.equal(dry.saved, false);
      console.log(
        `analyze_beats: ${beats.bpm} BPM (${beats.confidence}), ${beats.beatCount} beats, ${beats.downbeatCount} downbeats, candidates ${JSON.stringify(beats.tempoCandidates)}`,
      );
      // the agent's undo takes the grid back
      const gridOf = (id) =>
        page.evaluate(async (id) => {
          const { beatGridsExtension } = await import("/src/views/wave/beat-grid.ts");
          return !!window.app.project.extension(beatGridsExtension).value.clips[id];
        }, id);
      assert.equal(await gridOf(clipId), true);
      await client.callTool({ name: "undo", arguments: {} });
      assert.equal(await gridOf(clipId), false, "the agent's undo removed the saved grid");
      assert.equal((await warpState(clipId)).markers, 0, "the same undo step took the warp back");

      // warp: false saves the grid and leaves the clip alone
      const noWarp = parse(await client.callTool({ name: "analyze_beats", arguments: { clipId, warp: false } }));
      assert.equal(noWarp.saved, true);
      assert.equal(noWarp.warped, false);
      assert.equal(noWarp.warpSkipped, "warp-false");
      assert.equal((await warpState(clipId)).markers, 0, "warp: false leaves the clip unwarped");
      await client.callTool({ name: "undo", arguments: {} });
    }

    // ---- undo per author: the agent's undo takes back its own newest step (the comment edits, then the volume), never the person's
    await page.evaluate(() =>
      window.app.project.edit("my mute", () => window.app.project.setTrackMuted(window.app.project.tracks[0].id, true), {
        author: window.app.author,
      }),
    );
    const undone = [];
    for (let i = 0; i < 5; i++) {
      const r = await client.callTool({ name: "undo", arguments: {} });
      undone.push(r.content[0].text.slice(0, 60));
      const left = await page.evaluate(async () => {
        const m = await import("/src/views/comments/model.ts");
        return m.allComments(window.app.project).filter((c) => c.author === "Assistant").length;
      });
      if (left === 0 && (await page.evaluate((id) => window.app.project.tracks.find((x) => x.id === id).volume, info.id)) !== 0.5) break;
    }
    assert.equal(
      await page.evaluate((id) => window.app.project.tracks.find((x) => x.id === id).volume, info.id),
      info.volume,
      "the agent's undo restored the volume",
    );
    assert.equal(
      await page.evaluate(() => window.app.project.tracks[0].muted),
      true,
      "the person's own edit stayed (the agent's undo never touches it)",
    );
    const left = await page.evaluate(async () => (await import("/src/views/comments/model.ts")).allComments(window.app.project).length);
    assert.equal(left, 0, "the agent's comments were undone one step at a time");
    console.log(`undo steps: ${undone.length}`);
    void song;

    // ---- off: disconnects, the chip offers to connect again
    await page.locator('[data-role="mcp-stop"]').click();
    await waitState("off");
    assert.equal(await chip.innerText(), "連接 agent");
    assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "未連線");
    await page.waitForTimeout(800);
    const gone = await client.callTool({ name: "read_project", arguments: {} }).catch((e) => ({ isError: true, content: [{ text: String(e) }] }));
    assert.equal(gone.isError, true, "with the toggle off a tool call finds no page");
    console.log(`after off: ${String(gone.content[0].text).slice(0, 90)}`);
    await shot(page, "04-off");
    // the refused connection while no relay ran is the state under test (連線失敗), not a bug
    for (let i = errors.length - 1; i >= 0; i--) if (/ws:\/\/127\.0\.0\.1:\d+\/.*ERR_CONNECTION_REFUSED/.test(errors[i])) errors.splice(i, 1);
  } finally {
    await client.close().catch(() => undefined);
  }
});
