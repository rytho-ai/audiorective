#!/usr/bin/env node
/**
 * End-to-end proof, with no LLM, that an external agent can work in the REAL Staffroom page over MCP:
 * the relay (packages/mcp/dist/cli.js, stdio) + the MCP SDK client + headless Chrome on the running dev server.
 * The page is driven with real clicks; the agent side is plain MCP tool calls. The agent is off by default: it is allowed in Settings (side
 * panel), after which its chip and its tab appear.
 *
 * Needs: `pnpm --filter @audiorective/mcp build`, the dev server (`pnpm --filter @audiorective/staffroom dev`, port 5431) and Chrome
 * (PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, default /usr/bin/google-chrome). STAFFROOM_URL overrides the page address.
 */
import { createServer as createNetServer } from "node:net";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright";

const relayCli = fileURLToPath(new URL("../../../packages/mcp/dist/cli.js", import.meta.url));
if (!existsSync(relayCli)) {
  console.error("Build the relay first: pnpm --filter @audiorective/mcp build");
  process.exit(2);
}
const pageUrl = process.env.STAFFROOM_URL ?? "http://127.0.0.1:5431/?t=demo";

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

try {
  const probe = await fetch(pageUrl);
  if (!probe.ok) throw new Error(String(probe.status));
} catch (error) {
  console.error(`The page ${pageUrl} is not reachable (${error.message}). Start the dev server: pnpm --filter @audiorective/staffroom dev`);
  process.exit(2);
}

let relayPort = await freePort();
if (relayPort === 7777) relayPort = await freePort();
const client = new Client({ name: "staffroom-e2e-app", version: "0.0.0" });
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
  try {
    const result = await client.callTool({ name, arguments: args });
    return { isError: !!result.isError, text: text(result) };
  } catch (error) {
    return { isError: true, text: error instanceof Error ? error.message : String(error), threw: true };
  }
};
const op = (name, args) => call("run_operation", { name, ...(args ? { args } : {}) });

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-TW" });
  // The guided first play starts on a first visit; these scripts drive the page without it (scripts/first-play-e2e.mjs covers the guide).
  await context.addInitScript(() => localStorage.setItem("first-play:staffroom", "seen"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.__score?.project && window.__score?.proposals, null, { timeout: 30000 });
  const h = (fn, arg) => page.evaluate(fn, arg);
  const until = (fn, arg, timeout = 8000) => page.waitForFunction(fn, arg, { timeout });
  /** Show one tab of the side panel (Settings, Agent or History); the panel is open from the first step on. */
  const showTab = (name) => page.click(`#tab${name}`);
  /** The cello part and its notes, read from the page's Project. */
  const cello = await h(() => {
    const parts = window.__score.parts();
    const index = parts.findIndex((x) => x.instrument === "cello");
    return { clipId: parts[index].clipId, trackId: parts[index].trackId, index };
  });
  const celloNotes = (from, to) =>
    h(
      ([clipId, a, b]) => {
        const clip = window.__score.project.tracks.flatMap((t) => t.clips).find((c) => c.id === clipId);
        return clip.midi.notes.value
          .filter((n) => n.start >= a && n.start < b)
          .map((n) => ({ pitch: n.pitch, start: n.start, duration: n.duration }))
          .sort((x, y) => x.start - y.start);
      },
      [cello.clipId, from, to],
    );
  const version = () => h(() => window.__score.project.cells.version.value);
  const logText = () => h(() => document.querySelector("#chat").innerText);

  await step("with no agent allowed there is no agent chip, no You chip, no Agent tab and no agent undo", async () => {
    expect(
      (await page.locator("#agentChip, #youChip, #tabAgent, #undoAgent").evaluateAll((els) => els.every((el) => el.checkVisibility() === false))) ===
        true,
      "an agent control shows while the agent is off",
    );
    await page.click("#settingsBtn");
  });

  await step("the panel starts not connected: how to connect opens in place with real commands, and the mode is 先提議", async () => {
    expect((await page.textContent("#extStatusLabel")) === "未連線", "status should start as 未連線");
    expect(!(await page.isVisible("#extHow")), "connection steps should start collapsed");
    await page.click("#extHowBtn");
    expect(await page.isVisible("#extHow"), "connection steps hidden after opening How to connect");
    expect((await page.locator("#srcSeg, .chips, #chatForm").count()) === 0, "the old source switch, task chips or chat box are back");
    expect((await page.getAttribute('#modeSeg button[data-mode="propose"]', "aria-pressed")) === "true", "the default mode is not 先提議");
    expect((await page.textContent("#cmdClaude")) === "claude mcp add staffroom -- npx -y @audiorective/mcp@next --port 7777", "Claude Code command");
    expect((await page.textContent("#cmdCodex")) === "codex mcp add staffroom -- npx -y @audiorective/mcp@next --port 7777", "Codex command");
  });

  await step("setting the port updates the commands, and 複製並連線 copies the line and connects to the relay (已連線)", async () => {
    await page.fill("#extPort", String(relayPort));
    await page.press("#extPort", "Enter");
    expect((await page.textContent("#cmdClaude")).includes(`--port ${relayPort}`), "command did not follow the port");
    // 複製並連線: one click copies the line that starts the agent and lets it in.
    await page.click('[data-agent-pick="codex"]');
    expect((await page.textContent("#cmdStart")).startsWith("codex -c "), "the line did not follow the chosen agent");
    await page.click('[data-agent-pick="claude"]');
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.click("#copyConnect");
    const line = await h(() => navigator.clipboard.readText());
    expect(line.startsWith("claude '") && line.includes(`"--port","${relayPort}"`) && line === (await page.textContent("#cmdStart")), line);
    await until(() => document.querySelector("#extStatusLabel").textContent === "已連線");
    expect(!(await page.isVisible("#connectBox")), "the line to paste still shows once the agent is connected");
    expect((await h(() => document.querySelector("#agentSt").textContent)) === "已連線", "top chip does not say 已連線");
    const saved = await h(() => JSON.parse(localStorage.getItem("staffroom.externalAgent")));
    expect(saved.on === true && saved.port === relayPort, JSON.stringify(saved));
    expect(await page.locator("#youChip").isVisible(), "the You chip did not appear with the agent");
    await page.click("#agentChip");
    expect((await page.getAttribute("#tabAgent", "aria-selected")) === "true", "the Agent chip did not open the Agent tab");
    expect((await page.textContent("#agentStatusLabel")) === "已連線", "the Agent tab does not say 已連線");
  });

  await step("MCP: the agent reads the score, and the call shows in the activity log", async () => {
    const r = await op("score.read");
    expect(!r.isError && r.text.includes(cello.clipId), r.text.slice(0, 200));
    await until(() => document.querySelector("#chat").innerText.includes("讀樂譜"));
    await until(() => document.querySelector("#agentStatusDetail").textContent.includes("讀樂譜"));
  });

  await step(
    "MCP: a wrong mark call names what is accepted with an example; setTitle, setTempo and setSpelling work and show in the page",
    async () => {
      await page.click('#modeSegAgent button[data-mode="live"]');
      const bad = await op("score.setMark", { mark: "hairpin", range: { from: "x", to: "y" }, data: {} });
      expect(bad.isError && bad.text.includes('"direction" is required') && bad.text.includes("Example:"), bad.text);
      const title = await op("score.setTitle", { title: "E2E title" });
      expect(!title.isError, title.text);
      const tempo = await op("score.setTempo", { bpm: 70, measure: 3 });
      expect(!tempo.isError && tempo.text.includes('"measure": 3'), tempo.text);
      const read = (await op("score.read")).text;
      const white = /(?:^|[ |+])B(\d) \w+\.?(?:~)? (?:\{[^}]*\} )?@(note-\d+)/m.exec(read);
      if (white) {
        const sp = await op("score.setSpelling", { spellings: { [white[2]]: "Cb" } });
        expect(!sp.isError && sp.text.includes(`Cb${Number(white[1]) + 1}`), sp.text);
      }
      await until(() => document.querySelector("#tempoMore") && !document.querySelector("#tempoMore").hidden);
      await page.click('#modeSegAgent button[data-mode="live"]');
    },
  );

  await step(
    "先提議: propose_measures for the cello's bars 1-2 draws the purple boxes and the card with the reason; the score is unchanged",
    async () => {
      await page.click('#modeSegAgent button[data-mode="propose"]');
      const celloBefore = await celloNotes(0, 16);
      const v = await version();
      const reason = "Arpeggiate the chords under the flute.";
      const r = await call("propose_measures", {
        part: cello.index,
        reason,
        measures: [
          {
            measure: 1,
            notes: [48, 52, 55, 52].map((pitch, i) => ({ pitch, start: i, duration: 1 })),
          },
          {
            measure: 2,
            notes: [45, 48, 52, 48].map((pitch, i) => ({ pitch, start: i, duration: 1 })),
          },
        ],
      });
      expect(!r.isError && r.text.includes('"proposed"') && r.text.includes("score_status"), r.text);
      const waiting = JSON.parse((await call("score_status")).text);
      expect(waiting.mode === "propose", `score_status mode: ${waiting.mode}`);
      expect(JSON.stringify(waiting.pending) === JSON.stringify([{ part: cello.index, measures: [1, 2] }]), JSON.stringify(waiting));
      expect(waiting.lastProposal === null, "nothing was answered yet");
      await until(() => document.querySelectorAll("#overlay .propbox").length === 2);
      expect((await page.locator("#overlay .propbox").count()) === 2, "expected two purple boxes");
      expect(await page.isVisible("#propCard"), "card hidden");
      expect((await page.textContent("#propReason")) === reason, `reason: ${await page.textContent("#propReason")}`);
      expect((await page.textContent("#propText")).includes("2 個小節"), "card does not say how many measures");
      expect(JSON.stringify(await celloNotes(0, 16)) === JSON.stringify(celloBefore), "the score changed");
      expect((await version()) === v, "version moved");
      expect((await logText()).includes("提議小節"), "no log line");
    },
  );

  await step("in the page: ✓ on bar 1 writes it as an agent step, ✕ on bar 2 drops it", async () => {
    await page.click('#overlay [data-accept="0"]');
    await until(() => document.querySelectorAll("#overlay .propbox").length === 1);
    const bar1 = await celloNotes(0, 4);
    expect(JSON.stringify(bar1.map((n) => n.pitch)) === "[48,52,55,52]", JSON.stringify(bar1));
    const author = await h(() => window.__score.project.cells.historyEntries.value[0].author);
    expect(author === "agent", `newest history entry is by ${author}`);
    await page.click('#overlay [data-drop="1"]');
    await until(() => document.querySelectorAll("#overlay .propbox").length === 0);
    expect((await celloNotes(4, 8)).length === 0, "bar 2 was written");
    expect(!(await page.isVisible("#propCard")), "card still visible");
    expect((await celloNotes(0, 4)).length === 4, "bar 1 lost its notes");
  });

  await step("score_status tells the agent bar 1 was accepted and bar 2 rejected, once, and that nothing is waiting", async () => {
    const answered = JSON.parse((await call("score_status")).text);
    expect(answered.pending.length === 0, JSON.stringify(answered));
    expect(JSON.stringify(answered.lastProposal) === JSON.stringify([{ part: cello.index, accepted: [1], rejected: [2] }]), JSON.stringify(answered));
    expect(JSON.parse((await call("score_status")).text).lastProposal === null, "the outcome is reported once");
  });

  await step("the agent's pointer from `select` is drawn as the agent cursor", async () => {
    const r = await call("select", { pointer: { beat: 8, trackId: cello.trackId } });
    expect(!r.isError, r.text);
    await until(() => !!document.querySelector("#overlay .agentcur"));
  });

  await step("直接寫入 (real click): run_operation score.writeRange for bar 3 lands, is logged and appears in the history as the agent", async () => {
    await page.click('#modeSegAgent button[data-mode="live"]');
    expect(JSON.parse((await call("score_status")).text).mode === "live", "score_status does not show the switch to live");
    const r = await op("score.writeRange", {
      clipId: cello.clipId,
      from: 8,
      to: 12,
      notes: [41, 45, 48, 45].map((pitch, i) => ({ pitch, start: 8 + i, duration: 1 })),
    });
    expect(!r.isError && r.text.includes('"applied"'), r.text);
    expect(JSON.stringify((await celloNotes(8, 12)).map((n) => n.pitch)) === "[41,45,48,45]", "bar 3 notes missing");
    await until(() => document.querySelector("#chat").innerText.includes("改寫小節"));
    const line = await logText();
    expect(/大提琴 第 3 小節/.test(line), `log does not say which part and measure:\n${line}`);
    expect(await page.locator("#history li:first-child .dot.agent").count(), "newest history line is not in the agent colour");
    // The pointer comes back once the edit has been shown.
    await until(() => document.querySelectorAll("#overlay .agentcur").length === 1);
  });

  await step("a drag along a staff selects whole measures, and score_status tells the agent which", async () => {
    const at = await h((part) => {
      const { staves } = window.__score.layout;
      const r = document.getElementById("wrap").getBoundingClientRect();
      const [a, b] = [0, 1].map((m) => staves.find((s) => s.part === part && s.measure === m));
      return { x0: r.left + a.x + a.width * 0.6, x1: r.left + b.x + b.width * 0.5, y: r.top + (a.top + a.bottom) / 2 };
    }, cello.index);
    await page.mouse.move(at.x0, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x0 + 10, at.y);
    await page.mouse.move(at.x1, at.y, { steps: 6 });
    await page.mouse.up();
    await until(() => document.querySelectorAll("#overlay .measuresel").length === 1);
    expect((await h(() => String(getSelection()))) === "", "the drag must not select the page's text");
    const { selection } = JSON.parse((await call("score_status")).text);
    expect(JSON.stringify(selection) === JSON.stringify({ part: cello.index, measure: 1, toMeasure: 2 }), JSON.stringify(selection));
    await page.keyboard.press("Escape");
    await until(() => document.querySelectorAll("#overlay .measuresel").length === 0);
  });

  await step("an edit out of sight: the page scrolls to it and the notes change one after another, then the score is as written", async () => {
    await page.setViewportSize({ width: 1440, height: 420 });
    await h(() => scrollTo(0, 0));
    await page.waitForTimeout(2700); // the page stays put just after the person used it
    const notes = Array.from({ length: 16 }, (_, i) => ({ pitch: 48 + (i % 5), start: 24 + i / 2, duration: 0.5 }));
    await op("score.writeRange", { clipId: cello.clipId, from: 24, to: 32, notes });
    await until(() => document.querySelectorAll("#overlay .agentwrite").length === 1);
    expect((await celloNotes(24, 32)).length === 16, "the song does not have the whole edit while it is being shown");
    const drawn = (part) => window.__score.layout.hits.filter((x) => x.part === part && !x.rest && x.measure >= 6).length;
    const early = await h(drawn, cello.index);
    expect(early < 16, `all ${early} notes were drawn at once`);
    await until(() => document.querySelectorAll("#overlay .agentwrite").length === 0);
    expect((await h(drawn, cello.index)) === 16, "the staff does not show the whole edit at the end");
    await page.waitForTimeout(500);
    const seen = await h((part) => {
      const s = window.__score.layout.staves.find((x) => x.part === part && x.measure === 7);
      const top = document.getElementById("wrap").getBoundingClientRect().top;
      return top + s.bottom > 0 && top + s.top < innerHeight;
    }, cello.index);
    expect(seen, "the page did not scroll to the edit");
    await call("undo");
    await page.setViewportSize({ width: 1440, height: 900 });
    await h(() => scrollTo(0, 0));
  });

  await step("the playback copy follows the written score after the agent's edit", async () => {
    await until(() => !!window.__score.playback, null, 30000);
    const same = await h(() => {
      const count = (project) => project.tracks.flatMap((t) => t.clips).reduce((n, c) => n + (c.kind === "midi" ? c.midi.notes.value.length : 0), 0);
      return count(window.__score.playback.project) === count(window.__score.project);
    });
    expect(same, "playback has a different number of notes than the written score");
  });

  await step("撤回 Agent 上一批 takes back bar 3 and keeps bar 1", async () => {
    await showTab("History");
    await page.click("#undoAgent");
    await showTab("Agent");
    await until(
      ([id]) => {
        const clip = window.__score.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        return clip.midi.notes.value.every((n) => n.start < 8 || n.start >= 12);
      },
      [cello.clipId],
    );
    expect((await celloNotes(8, 12)).length === 0, "bar 3 is still there");
    expect((await celloNotes(0, 4)).length === 4, "bar 1 was taken back too");
  });

  await step(
    "a drum part: the agent writes a pattern with score.writeDrumPattern, reads it back as kit pieces, and one 撤回 Agent 上一批 takes it all back",
    async () => {
      // The violin part becomes the drum kit through the real instrument menu.
      await page.click('[data-menu="1"]');
      await page.click('[data-pick="1:drums"]');
      await until(() => window.__score.parts()[1].instrument === "drums", null, 30000);
      const drums = await h(() => window.__score.parts()[1].clipId);
      const count = () => h((id) => window.__score.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).midi.notes.value.length, drums);
      expect((await count()) === 0, "the drum part should start empty");
      const status = JSON.parse((await call("score_status")).text);
      expect(status.parts.includes("drums"), `score_status does not list the drum part: ${status.parts}`);
      const r = await op("score.writeDrumPattern", {
        clipId: drums,
        fromMeasure: 1,
        pattern: "hh: xxxxxxxx | sd: ..x...x. | bd: x...x...",
        repeat: 2,
      });
      expect(!r.isError && r.text.includes('"applied"'), r.text);
      expect((await count()) === 24, `expected 24 hits, got ${await count()}`);
      const read = await op("score.read", { clipId: drums });
      const plain = read.text.replace(/ @[\w,-]+/g, "");
      expect(
        plain.includes("drums m1 up: hh e | hh e | hh+sd e | hh e | hh e | hh e | hh+sd e | hh e"),
        `score.read does not name the pieces:\n${plain}`,
      );
      expect(plain.includes("drums m2 down: bd q | r q | bd q | r q"), "second bar missing");
      expect(await page.locator("#history li:first-child .dot.agent").count(), "newest history line is not in the agent colour");
      await showTab("History");
      await page.click("#undoAgent");
      await showTab("Agent");
      await until((id) => window.__score.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id).midi.notes.value.length === 0, drums);
      expect((await celloNotes(0, 4)).length === 4, "bar 1 of the cello was taken back too");
    },
  );

  await step("MCP: a held bass written with voice 2 reads back as two voices, is drawn in two, and score.setVoice clears it", async () => {
    // beats 24-28 are bar 7: a low C held for the bar under four moving notes (cello range, one staff)
    const w = await op("score.writeRange", {
      clipId: cello.clipId,
      from: 24,
      to: 28,
      notes: [
        { pitch: 36, start: 24, duration: 4, voice: 2 },
        ...[52, 53, 55, 57].map((pitch, i) => ({ pitch, start: 24 + i, duration: 1, voice: 1 })),
      ],
    });
    expect(!w.isError, w.text);
    const read = (await op("score.read")).text;
    expect(
      / m7 v1: E3 q @\S+ \| F3 q @\S+ \| G3 q @\S+ \| A3 q @/.test(read) && / m7 v2: C2 w @/.test(read),
      read
        .split("\n")
        .filter((l) => / m7/.test(l))
        .join(" // "),
    );
    await until(() => window.__score.layout.hits.some((x) => x.voice === 2 && !x.rest));
    const bass = /m7 v2: C2 w @(note-\d+)/.exec(read)[1];
    const cleared = await op("score.setVoice", { voices: { [bass]: null } });
    expect(!cleared.isError && cleared.text.includes('"auto"'), cleared.text);
    expect(/ m7 v2: C2 w @/.test((await op("score.read")).text), "the automatic rule should still give the held bass voice 2");
    const bad = await op("score.setVoice", { voices: { [bass]: 3 } });
    expect(bad.isError && bad.text.includes("must be 1, 2 or null"), bad.text);
  });

  await step(
    "MCP: writeRange with voice 1 rewrites the melody over the held bass and the bass survives; propose_measures with voice previews and accepts the same way; without voice the whole range goes",
    async () => {
      // bar 7 (beats 24-28) still holds the low C in voice 2 under four moving notes in voice 1 (the step above)
      const bassId = async () => /m7 v2: C2 w @(note-\d+)/.exec((await op("score.read")).text)?.[1];
      const bass = await bassId();
      expect(!!bass, "the held bass of bar 7 is not there to start with");
      const described = (await call("read_project")).text;
      expect(
        described.includes('WITHOUT \\"voice\\"') || described.includes('WITHOUT "voice"'),
        "the writeRange description does not say what happens without voice",
      );
      const melody = (pitches) => pitches.map((pitch, i) => ({ pitch, start: 24 + i, duration: 1 }));
      const w = await op("score.writeRange", { clipId: cello.clipId, from: 24, to: 28, voice: 1, notes: melody([55, 57, 59, 60]) });
      expect(!w.isError, w.text);
      const read = (await op("score.read")).text;
      expect(/ m7 v1: G3 q @\S+ \| A3 q @\S+ \| B3 q @\S+ \| C4 q @/.test(read), `the melody was not rewritten:\n${read}`);
      expect((await bassId()) === bass, "the held bass did not survive a voice 1 write (or got a new id)");
      const bad = await op("score.writeRange", { clipId: cello.clipId, from: 24, to: 28, voice: 3, notes: [] });
      expect(bad.isError && bad.text.includes("[1,2]"), `voice 3 should name 1 and 2: ${bad.text}`);

      // propose mode: the preview keeps the bass drawn, accepting keeps it too
      await page.click('#modeSegAgent button[data-mode="propose"]');
      const p = await call("propose_measures", {
        part: cello.index,
        reason: "A lower line over the same bass.",
        measures: [{ measure: 7, voice: 1, notes: [52, 53, 55, 57].map((pitch, i) => ({ pitch, start: i, duration: 1 })) }],
      });
      expect(!p.isError && p.text.includes('"proposed"'), p.text);
      await until(() => document.querySelectorAll("#overlay .propbox").length === 1);
      expect(await h(() => window.__score.layout.hits.some((x) => x.voice === 2 && !x.rest)), "the preview does not draw the held bass");
      await page.click('#overlay [data-accept="6"]');
      await until(() => document.querySelectorAll("#overlay .propbox").length === 0);
      expect(/ m7 v1: E3 q @\S+ \| F3 q @\S+ \| G3 q @\S+ \| A3 q @/.test((await op("score.read")).text), "the accepted line is not in bar 7");
      expect((await bassId()) === bass, "accepting a voice 1 proposal removed the held bass");

      // live again; without voice the range replaces every voice, as the description says
      await page.click('#modeSegAgent button[data-mode="live"]');
      const all = await op("score.writeRange", { clipId: cello.clipId, from: 24, to: 28, notes: [{ pitch: 60, start: 24, duration: 4 }] });
      expect(!all.isError, all.text);
      expect(!(await bassId()), "without voice the held bass should have been replaced with everything else");
      expect(JSON.stringify((await celloNotes(24, 28)).map((n) => n.pitch)) === "[60]", "bar 7 should hold only the new note");
    },
  );

  await step("an agent's edit label is shown as text in the history, never as markup", async () => {
    const label = '<img src=x onerror="window.__pwned=1">bold <b>label</b>';
    const r = await call("apply_edits", {
      expectedVersion: await version(),
      label,
      ops: [{ type: "setMarkers", markers: [{ name: "e2e", atBeat: 0 }] }],
    });
    expect(!r.isError, r.text);
    await until(() => document.querySelector("#history").textContent.includes("onerror"));
    expect((await page.locator("#history img, #history li b").count()) === 0, "the label was parsed as HTML");
    expect(!(await page.evaluate(() => window.__pwned)), "markup in a label ran script");
    expect((await page.locator("#history li:first-child").innerText()).includes("<b>label</b>"), "the label text is not shown as written");
    await call("undo");
  });

  await step("the switch off: status 未連線, and a further MCP call fails cleanly", async () => {
    await showTab("Settings");
    await page.click("#extToggle");
    await until(() => document.querySelector("#extStatusLabel").textContent === "未連線");
    expect((await h(() => document.querySelector("#agentSt").textContent)) === "未連線", "top chip");
    expect(
      await page.locator("#agentChip, #tabAgent").evaluateAll((els) => els.every((el) => el.checkVisibility() === false)),
      "the Agent chip or tab stays after the switch is off",
    );
    const saved = await h(() => JSON.parse(localStorage.getItem("staffroom.externalAgent")));
    expect(saved.on === false, "off not saved");
    const r = await op("score.read");
    expect(r.isError, `a call with the switch off should fail, got: ${r.text.slice(0, 120)}`);
    console.log(`      relay answered: ${r.text.slice(0, 140)}`);
    expect((await celloNotes(0, 4)).length === 4, "score changed");
  });
} finally {
  await browser.close().catch(() => {});
  await client.close().catch(() => {});
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
