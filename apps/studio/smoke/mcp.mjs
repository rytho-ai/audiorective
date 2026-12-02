// External agent over MCP: the 設定 toggle opens the bridge to the local @audiorective/mcp relay; a real MCP client (the official SDK, over
// stdio, exactly how Claude Code / Codex talk to the relay) lists and calls the studio's tools; the page changes under the assistant's id.
//  - UI: 設定 > 外部 agent（MCP）: toggle, port, status (未連線 / 連線中… / 已連線 / 連線失敗), copyable commands, top-bar chip
//  - tools: the library's tools + add_comment / reply_comment / resolve_comment / list_comments; edits are one Undo step each, authored 助理
//  - listen reports truePeakDbTP; turning the toggle off disconnects
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { assert, run } from "./lib.mjs";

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
const parse = (r) => JSON.parse(r.content.find((c) => c.type === "text").text);

await run("mcp", async ({ newStudio, errors }) => {
  const port = await freePort();
  const page = await newStudio();
  const status = () => page.locator('[data-role="mcp-status"]').getAttribute("data-state");
  const waitState = (state, timeout = 20_000) =>
    page.waitForFunction((s) => document.querySelector('[data-role="mcp-status"]')?.dataset.state === s, state, { timeout });

  // ---- the settings section: off by default, commands follow the port, nothing connects
  await page.locator('[data-side="settings"]').click();
  await page.locator('[data-section="mcp"]').waitFor();
  await page.locator('[data-section="mcp"]').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => window.app.settings.mcpEnabled.value), false, "off by default");
  assert.equal(await page.evaluate(() => window.app.settings.mcpPort.value), 7777);
  assert.equal(await status(), "off");
  assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "未連線");
  assert.match(
    await page.locator('[data-role="mcp-cmd-claude"]').innerText(),
    /^claude mcp add audiorective -- npx -y @audiorective\/mcp --port 7777$/,
  );
  const port_ = page.locator('[data-setting="mcp-port"]');
  await port_.fill(String(port));
  await port_.press("Enter");
  assert.match(await page.locator('[data-role="mcp-cmd-claude"]').innerText(), new RegExp(`--port ${port}$`));
  assert.match(await page.locator('[data-role="mcp-cmd-codex"]').innerText(), new RegExp(`"--port", "${port}"\\]`));
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(page.url()).origin })
    .catch(() => undefined);
  await page.locator('[data-role="mcp-copy-claude"]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
  if (copied !== null) assert.match(copied, /^claude mcp add audiorective -- npx/, "the copy button copies the exact command");
  assert.equal(await page.locator('[data-role="mcp-chip"]').isVisible(), false, "no chip while off");

  // ---- on, with no relay yet: connecting, then a failure that says why
  await page.locator('[data-setting="mcp-enabled"]').click();
  await page.waitForFunction(() => window.app.settings.mcpEnabled.value === true);
  await waitState("failed");
  assert.match(await page.locator('[data-role="mcp-reason"]').innerText(), new RegExp(`ws://127.0.0.1:${port}`));
  assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "連線失敗");
  await shot(page, "01-failed");

  // ---- the relay starts (an MCP client spawns it over stdio, like Claude Code would): the page connects by itself
  const client = new Client({ name: "studio-smoke", version: "0" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [relayCli, "--port", String(port), "--wait-ms", "15000"] });
  await client.connect(transport);
  try {
    await waitState("connected", 30_000);
    assert.equal(await page.locator('[data-role="mcp-status"]').innerText(), "已連線");
    assert.equal(await page.locator('[data-role="mcp-chip"]').isVisible(), true, "the top bar shows the connected agent");
    await shot(page, "02-connected");

    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const n of ["read_project", "apply_edits", "listen", "undo", "select", "add_comment", "reply_comment", "resolve_comment", "list_comments"])
      assert.ok(names.includes(n), `tools/list has ${n}: ${names.join(", ")}`);
    console.log(`tools: ${names.length} (${names.join(", ")})`);

    // ---- read, then a small edit: one Undo step under the assistant's id, logged
    const read = await client.callTool({ name: "read_project", arguments: {} });
    assert.ok(read.content[0].text.includes("Bass"), "read_project shows the open song");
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

    // ---- comments: add (bar), reply, resolve, list; one undo step each, authored 助理, violet
    const added = parse(
      await client.callTool({ name: "add_comment", arguments: { bar: 17, trackId: info.id, text: "the bass and the kick clash here" } }),
    );
    assert.equal(added.status, "applied");
    assert.equal(added.comment.startBeat, 64, "bar 17 of 4/4 is beat 64");
    assert.equal(added.comment.author, "助理");
    const song = parse(await client.callTool({ name: "add_comment", arguments: { startBeat: 8, endBeat: 16, text: "a whole-song remark" } }));
    const id = added.comment.id;
    const replied = parse(await client.callTool({ name: "reply_comment", arguments: { id, text: "maybe sidechain it" } }));
    assert.deepEqual(
      replied.comment.replies.map((r) => [r.author, r.text]),
      [["助理", "maybe sidechain it"]],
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
    const mine = stored.filter((c) => c.author === "助理");
    assert.equal(mine.length, 2);
    assert.equal(stored.find((c) => c.id === id).resolved, true);
    await page.locator('[data-role="comment-panel-toggle"]').click();
    await page.locator('[data-comment-item][data-author="助理"]').first().waitFor();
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
    for (const n of ["read_project", "apply_edits", "add_comment", "reply_comment", "resolve_comment", "list_comments"])
      assert.ok(logged.includes(n), `activity log has ${n}: ${logged.join(", ")}`);

    // ---- listen reports true peak next to the sample peak
    const heard = parse(await client.callTool({ name: "listen", arguments: { range: { startBeat: 8, endBeat: 12 } } }));
    assert.equal(heard.status, "rendered");
    assert.equal(typeof heard.truePeakDbTP, "number", "truePeakDbTP is present");
    assert.ok(heard.truePeakDbTP >= heard.peakDbFS - 0.01, `true peak ${heard.truePeakDbTP} >= sample peak ${heard.peakDbFS}`);
    console.log(`listen: peak ${heard.peakDbFS} dBFS, true peak ${heard.truePeakDbTP} dBTP, ${heard.loudnessLUFS} LUFS`);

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
        return m.allComments(window.app.project).filter((c) => c.author === "助理").length;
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

    // ---- off: disconnects, the chip goes away
    await page.locator('[data-setting="mcp-enabled"]').click();
    await waitState("off");
    assert.equal(await page.locator('[data-role="mcp-chip"]').isVisible(), false);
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
