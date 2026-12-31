// The metronome and the count-in follow the bar lines: in 7/8 they click seven eighths with the accent on the first,
// and the song starts exactly one eighth after the last count-in click.
import { assert, newEmptySong, run } from "./lib.mjs";

await run("metronome", async ({ newStudio }) => {
  const page = await newStudio({
    init: () => {
      window.__clicks = [];
      const start = AudioScheduledSourceNode.prototype.start;
      OscillatorNode.prototype.start = function (when = 0) {
        const hz = this.frequency.value;
        if (hz === 1760 || hz === 1100) window.__clicks.push((this.__click = { when, accent: hz === 1760 }));
        return start.call(this, when);
      };
      const disconnect = AudioNode.prototype.disconnect;
      AudioNode.prototype.disconnect = function (...args) {
        if (this.__click) this.__click.cut = true;
        return disconnect.apply(this, args);
      };
    },
  });
  await newEmptySong(page);
  await page.locator('[data-role="add-audio"]').click();
  await page.waitForFunction(() => window.app.project.tracks.length === 1);
  await page.evaluate(() => {
    const p = window.app.project;
    p.edit("meter", () => p.setTimeSignatureChanges([{ beat: 0, numerator: 7, denominator: 8 }]), { author: window.app.author });
    window.app.ui.metronome.value = true;
  });
  const eighth = await page.evaluate(() => 30 / window.app.project.tempoMap.bpmAtBeat(0));

  await page.locator('[data-role="record"]').click();
  await page.waitForFunction(() => window.__clicks.length >= 7 + 15, null, { timeout: 30_000 });
  const { clicks, beatZero } = await page.evaluate(() => ({
    clicks: window.__clicks.slice(0, 22),
    beatZero: window.app.ws.transport.timeline.beatToTime(0),
  }));
  await page.locator('[data-role="record"]').click();

  assert.deepEqual(
    clicks.map(({ accent }) => accent),
    clicks.map((_, i) => i % 7 === 0),
    "one accent every seven eighths, count-in included",
  );
  for (let i = 1; i < clicks.length; i++) {
    const gap = clicks[i].when - clicks[i - 1].when;
    assert.ok(Math.abs(gap - eighth) < 0.002, `click ${i} comes ${gap} s after the one before, not ${eighth}`);
  }
  assert.ok(Math.abs(beatZero - clicks[7].when) < 0.002, "the song starts where the count-in ends");
  await page.waitForFunction(() => window.app.ws.transport.state.value !== "playing");

  // ---- cancelling the count-in silences the clicks that are still to come, and the next take can start at once
  await page.waitForFunction(() => !document.querySelector('[data-role="record"]').classList.contains("on"));
  await page.evaluate(() => (window.__clicks.length = 0));
  await page.locator('[data-role="record"]').click();
  await page.waitForFunction(() => window.__clicks.length >= 7, null, { timeout: 30_000 });
  await page.locator('[data-role="record"]').click();
  await page.waitForTimeout(100);
  const rest = await page.evaluate(() => window.__clicks.filter((c) => c.when > window.app.ctx.currentTime).map((c) => !!c.cut));
  assert.ok(rest.length > 0, "the count-in was cancelled before its end");
  assert.ok(rest.every(Boolean), `no click sounds after the cancel: ${rest}`);
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value === "playing"), false);
});
