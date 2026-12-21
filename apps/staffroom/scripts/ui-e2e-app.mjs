#!/usr/bin/env node
/**
 * Checks of small UI behaviours in the REAL Staffroom page (headless Chrome on the running dev server), with real clicks and keys:
 * the instrument menu closes when the part's own instrument is picked again, the first keys typed right after Ctrl L or the lyric
 * button are not lost, and the metronome and count-in switches are kept across a reload and delay the start by one bar.
 *
 * The test machine may have no audio device, so the page's AudioContext clock is replaced by a wall clock (no sound is made).
 * Needs the dev server (`pnpm --filter @audiorective/staffroom dev`, port 5431) and Chrome (PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, default
 * /usr/bin/google-chrome). STAFFROOM_URL overrides the page address.
 */
import { chromium } from "playwright";

const pageUrl = process.env.STAFFROOM_URL ?? "http://127.0.0.1:5431/?t=waltz";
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

const wallClock = () => {
  const t0 = performance.now();
  Object.defineProperty(AudioContext.prototype, "currentTime", { get: () => (performance.now() - t0) / 1000, configurable: true });
  Object.defineProperty(AudioContext.prototype, "state", { get: () => "running", configurable: true });
  AudioContext.prototype.resume = () => Promise.resolve();
};

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? "/usr/bin/google-chrome",
  headless: true,
});
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-TW" });
  await context.addInitScript(wallClock);
  // The guided first play starts on a first visit; this script drives the page without it (scripts/first-play-e2e.mjs covers the guide).
  await context.addInitScript(() => localStorage.setItem("first-play:staffroom", "seen"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`      page error: ${e.message}`));
  await page.goto(pageUrl);
  await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 30000 });
  const h = (fn, arg) => page.evaluate(fn, arg);

  /** Select the first note of the first part with a real click. */
  const selectFirstNote = async () => {
    await h(() => window.scrollTo(0, 0));
    const at = await h(() => {
      const hit = window.__score.layout.hits.find((x) => !x.rest && !x.tab);
      const box = document.getElementById("wrap").getBoundingClientRect();
      return { x: box.left + hit.x, y: box.top + hit.ys[0] + 4 };
    });
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => window.__score.selection?.kind === "notes");
    await page.waitForTimeout(100); // the tool bar enables its buttons on the next frame
  };

  await step("picking the part's own instrument again closes the menu", async () => {
    const instrument = await h(() => window.__score.parts()[0].instrument);
    await page.click('[data-menu="0"]');
    expect((await page.locator("#mixer .menu.on").count()) === 1, "the menu did not open");
    await page.click(`[data-pick="0:${instrument}"]`);
    await page.waitForTimeout(100);
    expect((await page.locator("#mixer .menu.on").count()) === 0, "the menu is still open after picking the same instrument");
    expect((await page.getAttribute('[data-menu="0"]', "aria-expanded")) === "false", "the picker still says expanded");
    expect((await h(() => window.__score.parts()[0].instrument)) === instrument, "the instrument changed");
  });

  await step(
    "the notation choice lives in the instrument menu: it stays open, a numbered part gets a 123 badge, and it goes with Staff",
    async () => {
      await page.click('[data-menu="0"]');
      await page.click('[data-notation="0:numbered:0"]');
      await page.waitForTimeout(150);
      expect((await page.locator("#mixer .menu.on").count()) === 1, "the menu closed after a notation choice");
      expect((await page.locator('[data-notation="0:numbered:0"]').getAttribute("aria-checked")) === "true", "the choice is not marked");
      expect((await page.locator("#mixer .nbadge").first().textContent()) === "123", "no 123 badge on the part's row");
      await page.click('[data-notation="0:staff:0"]');
      await page.waitForTimeout(150);
      expect((await page.locator("#mixer .nbadge").count()) === 0, "the badge stays on a staff part");
      await page.keyboard.press("Escape");
      await page.mouse.click(5, 5);
    },
  );

  await step("the instrument menu answers the keyboard: Enter opens it on the first item, arrows move, Escape returns to the button", async () => {
    await page.focus('[data-menu="0"]');
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    expect((await h(() => document.activeElement?.dataset.pick?.startsWith("0:"))) === true, "the focus is not on the first item");
    const first = await h(() => document.activeElement.dataset.pick);
    await page.keyboard.press("ArrowDown");
    expect((await h(() => document.activeElement.dataset.pick)) !== first, "ArrowDown did not move");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    expect((await page.locator("#mixer .menu.on").count()) === 0, "Escape did not close the menu");
    expect((await h(() => document.activeElement?.dataset.menu)) === "0", "the focus did not return to the instrument button");
  });

  await step("More opens a small panel under its chip with room, natural vibrato and repeats; Escape and a click elsewhere close it", async () => {
    const open = async () => (await page.getAttribute("#moreSettingsBtn", "aria-expanded")) === "true";
    expect(!(await open()) && !(await page.locator("#roomSlider").isVisible()), "More starts open");
    await page.click("#moreSettingsBtn");
    expect((await open()) && (await page.locator("#roomSlider").isVisible()) && (await page.locator("#repBtn").isVisible()), "More did not open");
    await page.click("#repBtn");
    expect((await page.locator("#repMenu.on").count()) === 1, "the repeats menu did not open from More");
    await page.keyboard.press("Escape");
    expect((await page.locator("#repMenu.on").count()) === 0 && (await open()), "Escape should close the repeats menu first and leave More open");
    await page.keyboard.press("Escape");
    expect(!(await open()) && !(await page.locator("#vibBtn").isVisible()), "a second Escape did not fold More");
    await page.click("#moreSettingsBtn");
    await page.mouse.click(5, 300);
    expect(!(await open()), "a click elsewhere did not close More");
  });

  await step("a part's speaker opens its volume slider: it sets the track volume, Escape closes it and returns to the speaker", async () => {
    const volume = () => h(() => window.__score.project.tracks[0].volume);
    expect((await page.locator(".volmenu.on").count()) === 0, "a volume popover starts open");
    await page.click('[data-volbtn="0"]');
    expect((await page.locator(".volmenu.on").count()) === 1 && (await page.locator('[data-vol="0"]').isVisible()), "the popover did not open");
    await page.focus('[data-vol="0"]');
    const before = await volume();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    expect((await volume()) !== before, "the arrow keys did not change the volume");
    await page.keyboard.press("Escape");
    expect((await page.locator(".volmenu.on").count()) === 0, "Escape did not close the popover");
    expect((await h(() => document.activeElement?.dataset.volbtn)) === "0", "the focus did not return to the speaker");
    await page.click('[data-volbtn="0"]');
    await page.mouse.click(5, 300);
    expect((await page.locator(".volmenu.on").count()) === 0, "a click elsewhere did not close the popover");
  });

  await step(
    "the side panel opens from the gear (Settings) and the History chip, Esc and the close button close it, and it holds the theme",
    async () => {
      const theme = () => h(() => document.documentElement.dataset.theme ?? "system");
      const shown = () => page.getAttribute("#dock", "data-open");
      expect(
        (await shown()) === "false" && (await page.locator("#tabAgent").isHidden()),
        "the panel starts open, or shows the Agent tab without an agent",
      );
      await page.click("#settingsBtn");
      expect((await shown()) === "true" && (await page.getAttribute("#tabSettings", "aria-selected")) === "true", "the gear did not open Settings");
      await page.click('[data-theme-choice="dark"]');
      expect((await theme()) === "dark" && (await h(() => localStorage.getItem("staffroom.theme"))) === "dark", "Dark was not applied and kept");
      expect((await shown()) === "true", "the panel closed after a choice");
      await page.keyboard.press("Escape");
      expect((await shown()) === "false", "Esc did not close the panel while the keyboard was in it");
      expect((await h(() => document.activeElement?.id)) === "settingsBtn", "the keyboard did not return to the gear");
      await page.reload();
      await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 30000 });
      expect((await theme()) === "dark", "the theme was lost on reload");
      await page.click("#historyBtn");
      expect((await page.getAttribute("#tabHistory", "aria-selected")) === "true", "the History chip did not open History");
      await page.click("#tabSettings");
      expect((await page.locator('[data-theme-choice="dark"]').getAttribute("aria-checked")) === "true", "Settings does not mark Dark");
      await page.click('[data-theme-choice="system"]');
      expect((await theme()) === "system" && (await h(() => localStorage.getItem("staffroom.theme"))) === null, "System did not clear the choice");
      await page.click('[data-theme-choice="light"]');
      expect((await theme()) === "light", "Light was not applied");
      await page.click('[data-theme-choice="system"]');
      await page.click("#dockClose");
      expect((await shown()) === "false", "the close button did not close the panel");
    },
  );

  await step("J cycles a note through its written names (C-flat and B for a B), and the tempo field edits the tempo in force", async () => {
    // a note that is a B (or an E, F or C, which also have another name): find one in the first part and select it with a real click
    const at = await h(() => {
      const s = window.__score;
      const clip = s.project.tracks[0].clips[0];
      const note = clip.midi.notes.value.find((n) => [11, 4, 5, 0].includes(n.pitch % 12));
      const hit = s.layout.hits.find((x) => x.part === 0 && x.noteIds.includes(note.id));
      const box = document.getElementById("wrap").getBoundingClientRect();
      return { id: note.id, x: box.left + hit.x, y: box.top + hit.ys[0] + 4 };
    });
    await page.mouse.click(at.x, at.y);
    await page.waitForFunction(() => window.__score.selection?.kind === "notes");
    const name = () =>
      h((id) => {
        const text = window.__score.project.operations.call("score.read", {});
        const piece = text.split(/ \| |\n/).find((x) => new RegExp(`@(?:[^ ]*,)?${id}(?:,|$| )`).test(x + " "));
        return piece?.replace(/^[\w-]+ m\d+: /, "").split(" ")[0];
      }, at.id);
    const first = await name();
    await page.keyboard.press("j");
    await page.waitForTimeout(150);
    const second = await name();
    expect(first && second && first !== second, `J did not change the written name: ${first} then ${second}`);
    await page.keyboard.press("j");
    await page.waitForTimeout(150);
    expect((await name()) === first, "a second J did not come back to the first name");
    // the tempo field: select nothing, type a tempo; a change from a later measure keeps the first
    await page.click("#tempoBtn");
    await page.fill("#tempoEdit", "100");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    expect((await h(() => window.__score.project.tempoMap.initialBpm)) === 100, "the tempo field did not set the starting tempo");
    await h(() => window.__score.project.operations.call("score.setTempo", { bpm: 80, measure: 2 }, { author: "agent" }));
    await page.waitForTimeout(200);
    expect(await page.locator("#tempoMore").isVisible(), "the tempo field does not show that changes exist");
    await page.click("#tempoBtn");
    await page.fill("#tempoEdit", "90");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    const tm = await h(() => [window.__score.project.tempoMap.initialBpm, ...window.__score.project.tempoMap.changes.map((c) => c.bpm)]);
    expect(tm.length === 2 && tm[1] === 80, `the change after the field's stretch was disturbed: ${tm}`);
  });

  await step(
    "Ctrl Alt 2 writes the selected note in voice 2 (badge, status line, two voices drawn), the 聲部 menu sets it back to automatic, Ctrl Z undoes",
    async () => {
      await selectFirstNote();
      await page.keyboard.press("Control+Alt+2");
      await page.waitForFunction(
        () => document.getElementById("voiceBadge").textContent === "2" && !document.getElementById("voiceBadge").classList.contains("auto"),
      );
      expect((await h(() => document.getElementById("selinfo").textContent)).includes("聲部 2"), "the status line does not name voice 2");
      expect(await h(() => window.__score.layout.hits.some((x) => x.voice === 2 && !x.rest)), "no note is drawn in voice 2");
      await page.click("#voiceBtn");
      await page.click('#voiceMenu [data-voice="auto"]');
      await page.waitForFunction(() => document.getElementById("voiceBadge").classList.contains("auto"));
      expect(!(await h(() => window.__score.layout.hits.some((x) => x.voice === 2))), "automatic voice still draws voice 2");
      // Ctrl Z takes back the menu choice (voice 2 again), the second one takes back the shortcut
      await page.keyboard.press("Control+z");
      await page.waitForFunction(() => window.__score.layout.hits.some((x) => x.voice === 2 && !x.rest));
      await page.keyboard.press("Control+z");
      await page.waitForFunction(() => !window.__score.layout.hits.some((x) => x.voice === 2));
    },
  );

  await step("Ctrl L: keys typed in the same tick, before any frame, land in the lyric field", async () => {
    await selectFirstNote();
    const result = await h(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "l", ctrlKey: true, bubbles: true, cancelable: true }));
      const field = document.querySelector(".lyricedit");
      const focused = document.activeElement === field;
      document.execCommand("insertText", false, "la");
      const typed = field?.value;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return { focused, typed, kept: document.querySelector(".lyricedit")?.value, shown: document.querySelector(".lyricedit")?.style.opacity === "" };
    });
    expect(result.focused && result.typed === "la", JSON.stringify(result));
    expect(result.kept === "la" && result.shown, `the text was lost or the field never appeared: ${JSON.stringify(result)}`);
    await page.keyboard.press("Escape");
  });

  await step("the lyric button: the same, and real typing afterwards continues the syllable", async () => {
    await selectFirstNote();
    await page.evaluate(() => document.getElementById("lyricBtn").click());
    const early = await h(() => {
      document.execCommand("insertText", false, "a");
      return document.querySelector(".lyricedit")?.value;
    });
    expect(early === "a", `first key lost: ${early}`);
    await page.keyboard.type("bc");
    expect((await h(() => document.querySelector(".lyricedit")?.value)) === "abc", "typing after the frame did not continue");
    await page.keyboard.press("Space");
    await page.waitForFunction(() => window.__score.selection?.ids?.[0] === "note-2");
    const stored = await h(() => window.__score.project.cells.historyEntries.value.map((e) => e.label));
    expect(
      stored.some((label) => label.includes("abc")),
      `no lyric step: ${stored.join(" | ")}`,
    );
    await page.keyboard.press("Escape");
  });

  await step("節拍器 and 預備拍 switch on, are kept across a reload (the count-in is in the metronome's popover)", async () => {
    const pressed = async () => (await page.getAttribute("#metroBtn", "aria-pressed")) === "true";
    const counting = async () => (await page.getAttribute("#countInBtn", "aria-checked")) === "true";
    expect(!(await page.locator("#countInBtn").isVisible()), "the count-in switch is not folded away");
    await page.click("#metroBtn");
    await page.click("#metroMenuBtn");
    expect((await page.getAttribute("#metroMenuBtn", "aria-expanded")) === "true", "the popover did not open");
    await page.click("#countInBtn");
    expect((await pressed()) && (await counting()), "not on");
    expect((await page.getAttribute("#metroMenuBtn", "data-on")) === "1", "the arrow does not show that the count-in is on");
    await page.keyboard.press("Escape");
    expect(!(await page.locator("#countInBtn").isVisible()), "Escape did not close the popover");
    await page.reload();
    await page.waitForFunction(() => window.__score?.playback && document.getElementById("loadSt").hidden, null, { timeout: 30000 });
    await page.click("#metroMenuBtn");
    expect((await pressed()) && (await counting()), "not restored");
    await page.click("#metroMenuBtn");
  });

  await step("預備拍: one bar of clicks, the playhead and readout stay put, and the transport starts on the bar's end", async () => {
    const r = await h(async () => {
      const sleep = (ms) => new Promise((x) => setTimeout(x, ms));
      const s = window.__score;
      const bar = (3 * 60) / s.project.tempoMap.initialBpm; // the waltz is 3/4
      document.getElementById("playBtn").click();
      await sleep(bar * 500);
      const during = {
        counting: s.metronome.counting,
        beat: s.position().writtenBeat,
        pos: document.getElementById("pos").textContent,
        playhead: document.getElementById("playhead").style.display,
      };
      await sleep(bar * 500 + 700);
      const log = s.metronome.log;
      const countIn = log.filter((c) => c.countIn);
      document.getElementById("stopBtn").click();
      return {
        bar,
        during,
        kinds: countIn.map((c) => c.kind),
        errorMs: s.metronome.lastCountIn.error * 1000,
        span: s.metronome.lastCountIn.started - countIn[0].when,
      };
    });
    expect(r.during.counting && r.during.beat === 0 && r.during.pos === "1.1" && r.during.playhead === "none", JSON.stringify(r.during));
    expect(r.kinds.join() === "accent,beat,beat", `count-in clicks: ${r.kinds}`);
    expect(Math.abs(r.span - r.bar) < 0.005, `the count-in lasted ${r.span}s, a bar is ${r.bar}s`);
    expect(Math.abs(r.errorMs) < 3, `the transport started ${r.errorMs} ms from the bar's end`);
    console.log(`      start error ${r.errorMs.toFixed(3)} ms`);
  });
  await step("entering a note over a held bass keeps the bass, and entering in the bass's voice keeps the melody", async () => {
    // Measure 5 of the waltz (beats 12 to 15): a held D5 in voice 2 under E5 G5 C6 (the left hand of that bar is replaced away).
    await h(() => {
      const s = window.__score;
      const clipId = s.parts()[0].clipId;
      s.project.operations.call(
        "score.writeRange",
        {
          clipId,
          from: 12,
          to: 15,
          notes: [
            { pitch: 74, start: 12, duration: 3, voice: 2 },
            { pitch: 76, start: 12, duration: 1 },
            { pitch: 79, start: 13, duration: 1 },
            { pitch: 84, start: 14, duration: 1 },
          ],
        },
        { author: "agent" },
      );
    });
    await page.waitForTimeout(300);
    const clickHit = async (voice, order) => {
      const at = await h(pickNote, { voice, order });
      expect(at, "no such hit on the page");
      await h((y) => window.scrollTo(0, Math.max(0, y - 300)), at.pageY);
      const box = await h(() => document.getElementById("wrap").getBoundingClientRect().toJSON());
      await page.mouse.click(box.left + at.x, box.top + at.y);
    };
    const pickNote = ({ voice, order }) => {
      const hits = window.__score.layout.hits.filter((x) => x.part === 0 && x.staff === 0 && x.measure === 4 && !x.rest && (x.voice ?? 1) === voice);
      const hit = hits.sort((a, b) => a.start - b.start)[order];
      return hit && { x: hit.x, y: hit.ys[0], pageY: document.getElementById("wrap").getBoundingClientRect().top + hit.ys[0] + window.scrollY };
    };
    const clipNotes = () =>
      h(() => {
        const s = window.__score;
        const id = s.parts()[0].clipId;
        const clip = s.project.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
        return clip.midi.notes.value
          .filter((n) => n.start >= 12 && n.start < 15)
          .map((n) => ({ pitch: n.pitch, start: n.start, duration: n.duration }));
      });
    const before = await clipNotes();
    expect(before && before.length === 4, `the bar was not written: ${JSON.stringify(before)}`);
    // Voice 1: the second melody note (G5), N for input mode, then the letter A (the palette value is a quarter).
    await clickHit(1, 1);
    await page.waitForFunction(() => window.__score.selection?.kind === "notes");
    await page.keyboard.press("n");
    await page.keyboard.press("a");
    await page.waitForTimeout(150);
    let after = await clipNotes();
    const bass = after.find((n) => n.pitch === 74);
    expect(bass && bass.duration === 3, `the held bass did not survive entering over it: ${JSON.stringify(after)}`);
    expect(
      after.some((n) => n.start === 13 && n.pitch !== 79 && n.pitch !== 74),
      `the new note is missing: ${JSON.stringify(after)}`,
    );
    expect(!after.some((n) => n.pitch === 79), `the old note under the new one is still there: ${JSON.stringify(after)}`);
    // Voice 2: the held bass itself, then a letter: the melody must stay.
    await page.keyboard.press("Escape");
    await clickHit(2, 0);
    await page.waitForFunction(() => window.__score.selection?.kind === "notes");
    await page.keyboard.press("n");
    await page.keyboard.press("b");
    await page.waitForTimeout(150);
    after = await clipNotes();
    expect(after.filter((n) => n.pitch === 76 || n.pitch === 84).length === 2, `entering in voice 2 cleared the melody: ${JSON.stringify(after)}`);
    expect(!after.some((n) => n.pitch === 74), `the old bass note was not replaced: ${JSON.stringify(after)}`);
    await page.keyboard.press("Escape");
  });
} finally {
  await browser.close().catch(() => {});
}
console.log(failed ? `\n${failed} step(s) failed` : "\nAll steps passed");
process.exit(failed ? 1 : 0);
