// A mix planned in advance, performed by the built app. Run after pnpm build with node smoke/mix.mjs.
// It drives the same tools an agent gets, over the real MCP server, on the two built-in songs (Low Tide 120 BPM, Neon Relay 126 BPM).
// Alignment is read from both playheads at one context time, so a slow machine cannot change the result.
// Four cases run at a time, each on its own page and MCP server; `node smoke/mix.mjs <words>` runs the cases whose name has them.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const only = process.argv[2] ?? "";
const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const server = await preview({ preview: { port: 0, host: "127.0.0.1" } });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const errors = [];

/** one agent at one booth, with the cases it can run */
async function session() {
  const mcpPort = await freePort();
  const cli = fileURLToPath(new URL("../../../packages/mcp/dist/cli.js", import.meta.url));
  const agent = spawn(process.execPath, [cli, "--port", String(mcpPort)], { stdio: ["pipe", "pipe", "ignore"] });
  const waiting = new Map();
  let buffered = "";
  let id = 0;
  agent.stdout.on("data", (chunk) => {
    buffered += chunk;
    const lines = buffered.split("\n");
    buffered = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
  });
  const rpc = (method, params) =>
    new Promise((resolve) => {
      waiting.set(++id, resolve);
      agent.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  /** call a booth tool as an agent does; `text` is what the agent reads */
  const tool = async (name, args = {}) => {
    const { result, error } = await rpc("tools/call", { name, arguments: args });
    if (error) return { failed: true, text: error.message };
    const text = result.content.map((c) => c.text ?? "").join("\n");
    return { failed: !!result.isError, text, data: result.isError || !text.includes("{") ? null : JSON.parse(text.slice(text.indexOf("{"))) };
  };

  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "0" } });
  agent.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  let page;
  const at = (fn, arg) => page.evaluate(fn, arg);
  const until = (fn, arg) => page.waitForFunction(fn, arg, { polling: 10, timeout: 20_000 });

  /** a fresh booth: Low Tide playing on A from `from`, Neon Relay stopped on B at A's tempo */
  const booth = async (from = 40, link = "url") => {
    await page?.close();
    page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/?empty${link === "url" ? `&mcp=${mcpPort}` : ""}`);
    await until(() => window.app?.library.value.length);
    await at(() => {
      const song = (id) => app.library.value.find((e) => e.id === id);
      return Promise.all([app.loadInto(app.A, song("demo:low-tide")), app.loadInto(app.B, song("demo:neon-relay"))]);
    });
    await until(() => window.app?.decks.every((c) => c.track.value && !c.loading.value && c.grid && c.deck.cells.stretchReady.value));
    if (link === "switch") {
      await page.locator('[data-role="mcp-connect"]').click(); // the top bar opens Settings > AI agent
      assert.equal(await page.locator('[data-tab="agent"]').getAttribute("aria-current"), "true");
      await page.locator('[data-role="mcp-advanced"] summary').click();
      await page.locator('[data-role="mcp-port"]').fill(String(mcpPort));
      await page.locator('[data-role="mcp-port"]').blur();
      await page.locator('[data-setting="mcp.enabled"]').getByRole("switch").click();
    }
    await until(() => document.querySelector('[data-role="mcp-chip"]')?.dataset.state === "connected");
    assert.equal(await page.locator('[data-role="mcp-connect"]').isVisible(), false, "nothing left to connect");
    await until(() => app.autoGainLog?.A && app.autoGainLog?.B); // auto gain sets TRIM once it has measured a track
    await at((from) => (app.A.deck.seek(from), app.A.deck.play()), from);
    const r = await tool("match_tempo", { deck: "B" });
    assert.equal(r.failed, false, r.text);
    return r;
  };
  /** beats between the two decks' places in the bar, both read at one context time */
  const apart = () =>
    at(() => {
      const t = app.ctx.currentTime + 0.05;
      const d = app.B.phase(app.B.deck.positionAt(t)) - app.A.phase(app.A.deck.positionAt(t));
      return ((((d + 2) % 4) + 4) % 4) - 2;
    });
  const plan = async (moves, clock = "A") => {
    const r = await tool("schedule_mix", { clock, moves });
    assert.equal(r.failed, false, r.text);
    return r.data;
  };
  const why = "smoke";
  const ended = (reason) => until((r) => !app.mix.running.value && app.mix.ended.value?.reason === r, reason);
  const strip = (id) => at((id) => ["low", "mid", "high", "color", "trimDb"].map((k) => app[id].strip.params[k].value), id);

  const cases = {
    "tempo: matches without touching the tempo range, and refuses what does not fit": async () => {
      const r = await booth();
      assert.equal(r.data.bpm, 120);
      assert.equal(await at(() => app.B.keylock.value), true);
      const played = await tool("match_tempo", { deck: "A" });
      assert.match(played.text, /is playing/);
      await at(() => (app.settings.tempoRange.value = 0.08));
      await at(() => (app.B.baseGrid.value = { ...app.B.baseGrid.value, period: 60 / 140 })); // 14 % away
      const far = await tool("match_tempo", { deck: "B" });
      assert.ok(far.failed);
      assert.match(far.text, /-14\.3 %.*±8 %/);
      assert.equal(await at(() => app.settings.tempoRange.value), 0.08);
    },
    "load_track answers with the level of the track it loaded, not the one before": async () => {
      await booth();
      const was = (await strip("B"))[4];
      const r = await tool("load_track", { deck: "B", trackId: "demo:low-tide" });
      const trim = (await strip("B"))[4];
      assert.notEqual(trim, was);
      assert.ok(Math.abs(r.data.trimDb - trim) < 0.001, `said ${r.data.trimDb}, is ${trim}`);
    },
    "a whole mix lands on the bar and leaves the booth clean": async () => {
      await booth();
      const before = { A: await strip("A"), B: await strip("B") };
      const fx = await at(() => JSON.stringify({ ...app.engine.fx.state, target: [...app.engine.fx.state.target] }));
      const { data: bars } = await tool("beat_times", { deck: "A", from: 41, to: 60 });
      assert.deepEqual(bars.bars.slice(0, 3), [42, 44, 46]);
      const { data: own } = await tool("beat_times", { deck: "B", from: 0, to: 20 });
      const from = own.bars[4];
      const r = await plan([
        { at: 42, do: "set", deck: "B", control: "low", to: -26, why: "first the drums" },
        { at: 42, do: "play", deck: "B", from, why: "in we go" },
        { at: 42, do: "set", control: "crossfader", to: 0.5, over: 4, why: "meet in the middle" },
        { at: 44, do: "set", deck: "A", control: "low", to: -26, why: "swap the bass" },
        { at: 44, do: "set", deck: "B", control: "low", to: 0, why: "swap the bass" },
        { at: 44, do: "echo", deck: "A", beats: 0.5, wet: 0.4, why: "throw it away" },
        { at: 44, do: "set", control: "crossfader", to: 1, over: 4, why: "all yours" },
        { at: 46, do: "pause", deck: "A", why: "thanks" },
      ]);
      assert.deepEqual(r.lands, [{ at: 42, deck: "B", heardBeat: 1, itsBeat: 1, offByBeats: 0 }]);
      assert.deepEqual(r.warnings, []);
      await until(() => app.B.deck.cells.playing.value);
      assert.equal(await at(() => app.B.strip.params.low.value), -26, "the bass is out before the first beat");
      assert.ok(Math.abs(await apart()) < 0.01, `off by ${await apart()} beats`);
      const waveform = await at(() => {
        const t = app.ctx.currentTime + 0.05;
        return [app.A.deck.positionAt(t) - 42, app.B.deck.positionAt(t)];
      });
      assert.ok(Math.abs((waveform[1] - from) * 1.05 - waveform[0]) < 0.006, "deck B is where a start at exactly 42 s puts it");
      await ended("done");
      assert.deepEqual(await at(() => [app.engine.xf.pos, app.A.deck.cells.playing.value, app.B.deck.cells.playing.value]), [1, false, true]);
      await until((v) => app.A.strip.params.low.value === v, before.A[0]);
      assert.deepEqual(await strip("A"), before.A);
      assert.deepEqual(await strip("B"), before.B);
      await until((was) => JSON.stringify({ ...app.engine.fx.state, target: [...app.engine.fx.state.target] }) === was, fx);
      assert.equal(await at(() => app.mix.made.length), 8);
    },
    "a start and a jump are exact when the clock ticks while they are made": async () => {
      await booth();
      await at(() => {
        const { deck } = app.B;
        const seek = deck.seek.bind(deck);
        window.ticks = [];
        // the first seek of a move reaches the player one block of the audio clock after the mix has read it
        deck.seek = (to) => {
          const [t, late] = [app.ctx.currentTime, performance.now() + 50];
          if (window.ticks.length < app.mix.made.length + 1) {
            while (app.ctx.currentTime === t && performance.now() < late);
            window.ticks.push(app.ctx.currentTime - t);
          }
          seek(to);
        };
      });
      await plan([
        { at: 42, do: "play", deck: "B", from: 10, why },
        { at: 44, do: "jump", deck: "B", to: 20, why },
        { at: 46, do: "pause", deck: "A", why },
      ]);
      const off = (from, to) =>
        at(
          ([from, to]) => {
            const t = app.ctx.currentTime + 0.05;
            return (app.B.deck.positionAt(t) - to) * 1.05 - (app.A.deck.positionAt(t) - from);
          },
          [from, to],
        );
      await until(() => app.mix.made.length === 1);
      const start = await off(42, 10);
      await until(() => app.mix.made.length === 2);
      const jump = await off(44, 20);
      const ticks = await at(() => window.ticks);
      assert.ok(ticks.length === 2 && ticks.every((t) => t > 0), `the clock ticked in both: ${ticks}`);
      assert.ok(Math.abs(start) < 0.0015 && Math.abs(jump) < 0.0015, `off by ${start} s and ${jump} s, ticks ${ticks}`);
    },
    "the plan follows the record: pause and seek move it, a loop holds it": async () => {
      await booth();
      await plan([{ at: 43, do: "play", deck: "B", from: 0, why }]);
      await at(() => app.A.deck.pause());
      await until((t) => app.ctx.currentTime > t, (await at(() => app.ctx.currentTime)) + 4);
      assert.equal(await at(() => app.B.deck.cells.playing.value), false, "it waits while the record stands still");
      assert.equal((await tool("describe_booth")).data.mix.next.inSeconds, null);
      await at(() => (app.A.deck.seek(42), app.A.beatLoop(1), app.A.deck.play()));
      await until((t) => app.ctx.currentTime > t, (await at(() => app.ctx.currentTime)) + 2);
      assert.equal(await at(() => app.B.deck.cells.playing.value), false);
      await at(() => (app.A.loopExit(), app.A.deck.seek(42.2)));
      await until(() => app.B.deck.cells.playing.value);
      const t = await at(() => app.mix.made[0].ctxTime);
      assert.ok(Math.abs((await at((t) => app.A.deck.positionAt(t + 1) - 1, t)) - 43) < 0.005, "it starts when the record is at 43 s");
      const off = await apart();
      assert.ok(Math.abs(Math.abs(off) - 2) < 0.02, `43 s is the third beat, B starts on the first: ${off} apart`);
    },
    "a new tempo on the record that plays takes the matched deck with it": async () => {
      await booth();
      await plan([
        { at: 43, do: "play", deck: "B", from: 0, why },
        { at: 49, do: "pause", deck: "A", why },
      ]);
      await at(() => app.A.setFader(0.25)); // +2 %
      await until(() => app.B.deck.cells.playing.value);
      await at(() => app.A.setFader(0.5)); // and again while both play
      await until(() => app.A.deck.positionAt() > 48);
      assert.ok(Math.abs(Math.abs(await apart()) - 2) < 0.03, `43 s is the third beat, B started on the first: ${await apart()}`);
    },
    "a move past the end of the record still comes": async () => {
      await booth(93);
      const r = await plan([{ at: 98, do: "play", deck: "B", from: 0, why }]);
      assert.match(r.warnings.join(), /Nothing plays from 96\.00 to 98\.00/);
      const start = await at(() => app.ctx.currentTime + (96 - app.A.deck.positionAt()));
      await until(() => app.B.deck.cells.playing.value);
      const [t, p] = await at(() => [app.ctx.currentTime + 0.05, app.B.deck.positionAt(app.ctx.currentTime + 0.05)]);
      const off = p * 1.05 - (t - start - 2);
      assert.ok(Math.abs(off) < 0.01, `2 s after the record ran out, off by ${off} s`);
    },
    "a hand on a control keeps it": async () => {
      await booth();
      await plan([
        { at: 41, do: "set", deck: "A", control: "mid", to: -26, over: 8, why },
        { at: 41, do: "set", deck: "A", control: "high", to: -12, over: 4, why },
        { at: 46, do: "set", deck: "A", control: "mid", to: 0, why },
        { at: 46, do: "set", deck: "A", control: "high", to: 0, why },
      ]);
      await until(() => app.A.strip.params.mid.value < -5);
      await at(() => (app.A.strip.params.mid.value = 3));
      await ended("done");
      assert.deepEqual((await strip("A")).slice(1, 3), [3, 0]);
      await at(() => app.A.deck.pause());
      await until((t) => app.ctx.currentTime > t, (await at(() => app.ctx.currentTime)) + 0.3);
      assert.equal((await strip("A"))[1], 3, "what the person set is not put back");
    },
    "a hand on a control counts before the plan has touched it, and the next plan starts from there": async () => {
      await booth();
      await plan([
        { at: 42, do: "set", deck: "A", control: "low", to: -26, why },
        { at: 42, do: "set", control: "crossfader", to: 1, over: 1, why },
        { at: 42, do: "set", deck: "A", control: "high", to: -6, why },
      ]);
      await at(() => ((app.A.strip.params.low.value = 3), app.commands.run("xfader.set", "down", { position: 0.2 })));
      await ended("done");
      assert.deepEqual(await at(() => [app.A.strip.params.low.value, app.engine.xf.pos, app.A.strip.params.high.value]), [3, 0.2, -6]);
      await at(() => (app.A.strip.params.high.value = 4));
      const t = await at(() => app.A.deck.positionAt());
      await plan([
        { at: t + 1, do: "set", deck: "A", control: "high", to: -26, why },
        { at: t + 1.5, do: "pause", deck: "A", why },
      ]);
      await ended("done");
      await until(() => app.A.strip.params.high.value === 4);
    },
    "a short pause of the record leaves the plan's work on it alone": async () => {
      await booth();
      await plan([
        { at: 40.6, do: "set", deck: "A", control: "low", to: -26, why },
        { at: 40.6, do: "set", deck: "A", control: "filter", to: 0.8, over: 4, why },
        { at: 43, do: "play", deck: "B", from: 0, why },
      ]);
      await until(() => app.A.strip.params.color.value > 0.2);
      await at(() => app.A.deck.pause());
      await until((t) => app.ctx.currentTime > t, (await at(() => app.ctx.currentTime)) + 0.4);
      await at(() => app.A.deck.play());
      await ended("done");
      assert.deepEqual(await at(() => [app.A.strip.params.low.value, app.A.strip.params.color.value]), [-26, 0.8]);
    },
    "a roll into a jump: the loop holds, and the jump leaves it": async () => {
      await booth();
      await plan([
        { at: 42, do: "play", deck: "B", from: 0, why },
        { at: 42, do: "loop", deck: "B", from: 0, end: 60 / 126, why },
        { at: 43, do: "loop", deck: "A", from: 42.5, end: 43, why },
        { at: 45, do: "jump", deck: "A", to: 60, why },
        { at: 46, do: "pause", deck: "B", why },
      ]);
      await until(() => app.mix.made.length === 3);
      assert.ok(await at(() => app.B.deck.cells.loop.value?.end < 0.5 && app.B.deck.positionAt() < 0.5), "a loop given with the start holds");
      await until(() => app.mix.made.length === 4);
      assert.equal(await at(() => app.A.deck.cells.loop.value), null);
      assert.ok(Math.abs(await at(() => app.A.deck.positionAt(app.mix.made[3].ctxTime + 1) - 61)) < 0.005);
      await ended("done");
    },
    "a scratch keeps the beat, a backspin stops the record": async () => {
      await booth();
      const sounds = (await tool("find_sounds", { deck: "B", from: 7, to: 10 })).data.sounds;
      assert.ok(
        sounds.some((s) => Math.abs(s.at - 16 * (60 / 126)) < 0.004),
        JSON.stringify(sounds),
      );
      const r = await plan([
        { at: 41, do: "set", control: "crossfader", to: 0.5, why },
        { at: 42, do: "scratch", deck: "B", from: 16 * (60 / 126), phrase: ["drop", "baby", "chirp", "transform"], why },
        { at: 44, do: "play", deck: "B", from: 0, why },
        { at: 45, do: "scratch", deck: "A", phrase: ["scribble", "crab"], why },
        { at: 47, do: "backspin", deck: "A", beats: 2, why },
      ]);
      assert.deepEqual([r.hands.map((h) => h.until), r.lands[0].offByBeats, r.warnings], [[44, 46, 48], 0, []]);
      await until(() => app.B.hand.on.value);
      const held = await at(() => {
        const t = app.mix.made.find((m) => m.do === "scratch").ctxTime;
        return [0.2, 0.625, 0.75].map((s) => app.B.recordAt(t + s) - 16 * (60 / 126)).concat(app.B.deck.cells.playing.value);
      });
      assert.ok(held[0] > 0.15 && held[1] > 0.17 && Math.abs(held[2]) < 0.01 && held[3] === false, `the record moves under the hand: ${held}`);
      await until(() => app.A.hand.on.value);
      await until(() => !app.A.hand.on.value);
      assert.ok(Math.abs(await apart()) < 0.01, "after the scratch the record is where it would have been");
      await ended("done");
      assert.deepEqual(await at(() => [app.A.deck.cells.playing.value, app.B.deck.cells.playing.value]), [false, true]);
      assert.ok(await at(() => app.A.deck.positionAt() < 46), "spun back");
    },
    "taking a deck, changing its track or skipping ahead ends the plan": async () => {
      await booth();
      await plan([
        { at: 41, do: "play", deck: "B", from: 0, why },
        { at: 41, do: "set", deck: "B", control: "low", to: -26, why },
        { at: 60, do: "pause", deck: "A", why },
      ]);
      await until(() => app.B.deck.cells.playing.value);
      await at(() => app.commands.run("deck.B.play"));
      await ended("hand");
      await until(() => app.B.strip.params.low.value === 0);
      assert.equal(await at(() => app.A.deck.cells.playing.value), true, "the record on air plays on");

      await booth();
      await plan([{ at: 60, do: "play", deck: "B", from: 0, why }]);
      await at(() =>
        app.loadInto(
          app.B,
          app.library.value.find((e) => e.id === "demo:low-tide"),
        ),
      );
      await ended("track");

      await booth();
      await plan([
        { at: 41, do: "play", deck: "B", from: 0, why },
        { at: 60, do: "jump", deck: "B", to: 8, why },
      ]);
      await until(() => app.B.deck.positionAt() > 0.5);
      await at(() => app.commands.run("deck.B.seek", "down", { seconds: 60 }));
      await ended("hand");

      await booth();
      await plan([{ at: 45, do: "play", deck: "B", from: 0, why }]);
      await at(() => app.A.deck.pause());
      for (const to of [42, 43, 44, 45, 46]) await at((to) => app.A.deck.seek(to), to);
      assert.equal(await at(() => app.mix.running.value), true, "someone may drag past it and back");
      await at(() => app.A.deck.play());
      await ended("skipped");

      await booth();
      await plan([{ at: 45, do: "play", deck: "B", from: 0, why }]);
      await at(() => app.A.deck.seek(95.99));
      await ended("skipped");

      await booth();
      await plan([{ at: 45, do: "play", deck: "B", from: 0, why }]);
      await at(() => app.A.deck.seek(50));
      await ended("skipped");
      assert.equal(await at(() => app.B.deck.cells.playing.value), false);
      assert.equal((await tool("describe_booth")).data.mix.lastEnded.reason, "skipped");
    },
    "cancel_mix, the Stop button, a newer plan and Disconnect": async () => {
      await booth();
      const far = [{ at: 60, do: "play", deck: "B", from: 0, why }];
      await plan(far);
      assert.match((await tool("cancel_mix")).text, /not made: 1/);
      await plan(far);
      await page.locator('[data-role="mcp-mix-stop"]').click();
      await ended("asked");
      await plan(far);
      await plan([{ at: 61, do: "play", deck: "B", from: 0, why }]);
      assert.equal(await at(() => app.mix.next().move.at), 61);
      assert.match((await tool("blend", { to: "B", startTarget: true })).text, /cancel_mix/);
      await at(() => app.mix.cancel());

      await booth(40, "switch");
      await plan(far);
      await page.locator('[data-setting="mcp.enabled"]').getByRole("switch").click();
      await ended("asked");
    },
    "a plan that cannot be played is refused in words": async () => {
      await booth();
      const refused = async (moves, says) => {
        const r = await tool("schedule_mix", { clock: "A", moves });
        assert.ok(r.failed, `accepted: ${JSON.stringify(moves)}`);
        assert.match(r.text, says);
        assert.equal(await at(() => app.mix.running.value), false);
      };
      await refused([{ at: 10, do: "play", deck: "B", from: 0, why }], /has passed/);
      await refused([{ at: 60, do: "play", deck: "B", from: 500, why }], /runs from 0 to/);
      await refused([{ at: 60, do: "jump", deck: "B", to: 5, why }], /is not playing then/);
      await refused([{ at: 60, do: "play", deck: "A", from: 5, why }], /already playing then/);
      await refused(
        [{ at: 60, do: "set", control: "crossfader", to: 1, bars: 4, why }],
        /"bars" is not used by set, which takes "control", "to", "over"/,
      );
      await refused([{ at: 60, do: "set", deck: "A", control: ["crossfader"], to: 1, why }], /"control" must be one of/);
      const scratch = { at: 60, do: "scratch", deck: "B", from: 2, phrase: ["drop", "baby"], why };
      const heard = async (to) => (await plan([scratch, { at: 60, do: "set", control: "crossfader", to, why }])).warnings.join();
      assert.deepEqual([await heard(0.5), /hardly be heard/.test(await heard(0))], ["", true]);
      await at(() => app.mix.cancel());
      await refused([scratch, { at: 60.5, do: "play", deck: "B", from: 0, why }], /hand is still on deck B then. It lets go at 61\.000/);
      await refused([{ ...scratch, phrase: ["moonwalk"] }], /"phrase" must be a list/);
      const silent = await plan([
        { at: 60, do: "play", deck: "B", from: 0, why },
        { at: 60, do: "set", control: "crossfader", to: 0, why },
        { at: 64, do: "pause", deck: "A", why },
      ]);
      assert.match(silent.warnings.join(), /only deck B plays, and the crossfader keeps it silent/);
      const roll = await plan([
        { at: 92, do: "loop", deck: "A", from: 90, end: 92, why },
        { at: 98, do: "play", deck: "B", from: 0, why },
      ]);
      assert.deepEqual([roll.lands[0].offByBeats, roll.warnings], [0, []], "a loop set at its end keeps the record going");
      const off = await plan([{ at: 60.5, do: "play", deck: "B", from: 0, why }]);
      assert.equal(off.lands[0].offByBeats, -1);
      assert.match(off.warnings.join(), /1\.00 beats behind/);
      await at(() => app.B.setTempoRatio(1));
      assert.match((await plan([{ at: 60, do: "play", deck: "B", from: 0, why }])).warnings.join(), /126\.0 BPM against 120\.0/);
      assert.match((await plan([{ at: 60, do: "pause", deck: "A", why }])).warnings.join(), /Nothing plays after/);
    },
    "the thought behind each move is on screen as it comes up": async () => {
      await booth();
      const said = page.locator('[data-role="mcp-thought"]');
      await at(() => {
        window.seen = [];
        app.mix.thought.subscribe((v) => v && seen.push([v.why, app.A.deck.positionAt()]), { immediate: false });
      });
      await plan([
        { at: 43, do: "play", deck: "B", from: 0, why: "Your kick gets the floor first." },
        { at: 43, do: "set", deck: "B", control: "low", to: -26, why: "not shown: same moment" },
        { at: 45, do: "set", deck: "B", control: "low", to: 0, why: "Bring the bounce back." },
      ]);
      assert.match(await said.textContent(), /planned/);
      await until(() => document.querySelector('[data-role="mcp-thought"]').textContent.startsWith("Your kick"));
      await until(() => document.querySelector('[data-role="mcp-thought"]').textContent.startsWith("Bring the"));
      await ended("done");
      const seen = await at(() => window.seen);
      assert.deepEqual(
        seen.map((s) => s[0]),
        ["Your kick gets the floor first.", "Bring the bounce back."],
      );
      assert.ok(seen[0][1] < 43 && seen[1][1] < 45, "each one before its move");
      await until(() => app.mix.thought.value === null);
      assert.equal(await said.isVisible(), false);
    },
  };
  return { cases, close: () => (agent.kill(), context.close()) };
}

try {
  let names = null;
  const worker = async () => {
    const { cases, close } = await session();
    names ??= Object.keys(cases).filter((n) => n.includes(only));
    try {
      for (let name; (name = names.shift()); ) {
        await cases[name]().catch((e) => {
          throw new Error(`"${name}" failed`, { cause: e });
        });
        console.log("ok   " + name);
      }
    } finally {
      await close();
    }
  };
  const failed = (await Promise.allSettled([worker(), worker(), worker(), worker()])).filter((w) => w.status === "rejected");
  for (const f of failed) console.error(f.reason);
  assert.equal(failed.length, 0);
  assert.deepEqual(errors, []);
  console.log("PASS mix");
} finally {
  await browser.close();
  server.httpServer.close();
}
