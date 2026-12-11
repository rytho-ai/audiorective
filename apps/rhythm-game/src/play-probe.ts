// Dev-only (?probe): an automated player that sends real KeyboardEvents, plus helpers for the P2 checks.
// Events are created and dispatched at a target performance.now() (spun to), so their own timeStamp is the press time;
// they go through the same window listener a keyboard uses.
import type { GameEngine } from "./engine/engine";
import type { Play } from "./engine/play";
import type { Shell } from "./shell";
import type { AutoPlayer } from "./engine/autoplayer";
import { AudioRecorder } from "@audiorective/recorder";

export function installPlayProbe(engine: GameEngine, shell: Shell, play: Play, player: AutoPlayer) {
  const fire = player.fire;
  const startPlayer = player.start;
  const stopPlayer = player.stop;
  const playerLog = player.log;

  const click = (label: string) => {
    const b = [...document.querySelectorAll("button")].find(
      (x) => x.textContent?.replace(/\s+/g, "").includes(label.replace(/\s+/g, "")) && x.getClientRects().length > 0,
    );
    b?.click();
    return !!b;
  };

  /** Input-to-sound: record the hit samplers' own output (graph time, before the platform's output stage), press
   *  `n` times with synthetic keydowns at known performance.now() times, find each sound's first sample, and report
   *  onset(ctx time) - heardContextTime(event.timeStamp). The recorder's take.startTime is checked against a hit
   *  scheduled at a known `when` first. Needs the game running (keys are only read while playing). */
  async function measureHitDelay(n = 12, code = "KeyF") {
    const rec = new AudioRecorder(engine.ctx, { channels: 1 });
    await rec.ready;
    engine.hitSamplers.hitCentre.connect(rec.input);
    engine.hitSamplers.hitRim.connect(rec.input);
    const take = rec.record();
    await new Promise((r) => setTimeout(r, 300));
    // reference: a hit scheduled at W
    const W = engine.ctx.currentTime + 0.3;
    engine.hitSamplers.hitCentre.trigger({ when: W, velocity: 1 });
    await new Promise((r) => setTimeout(r, 500));
    const presses: { ts: number; heard: number; handlerMs: number; aheadMs: number; ctxAtHandler: number }[] = [];
    for (let i = 0; i < n; i++) {
      const target = performance.now() + 250 + Math.random() * 40; // not locked to the render quantum
      await new Promise((r) => setTimeout(r, Math.max(0, target - performance.now() - 10)));
      while (performance.now() < target);
      const before = performance.now();
      const ev = new KeyboardEvent("keydown", { code, key: "f", bubbles: true, cancelable: true });
      window.dispatchEvent(ev);
      const l = play.latency();
      presses.push({
        ts: ev.timeStamp,
        heard: engine.heardContextTime(ev.timeStamp),
        handlerMs: l.lastHandler,
        aheadMs: l.lastAhead,
        ctxAtHandler: engine.ctx.currentTime,
      });
      window.dispatchEvent(new KeyboardEvent("keyup", { code, key: "f", bubbles: true }));
      void before;
    }
    await new Promise((r) => setTimeout(r, 400));
    await rec.stop().catch(() => undefined);
    const t = await take;
    const data = t.channels[0];
    const sr = t.sampleRate;
    const onsetAfter = (ctxFrom: number, ctxTo: number) => {
      for (let i = Math.max(0, Math.floor((ctxFrom - t.startTime) * sr)); i < Math.min(data.length, Math.floor((ctxTo - t.startTime) * sr)); i++)
        if (Math.abs(data[i]) > 0.004) return t.startTime + i / sr;
      return null;
    };
    const refOn = onsetAfter(W - 0.05, W + 0.2);
    const refErrMs = refOn === null ? null : (refOn - W) * 1000;
    const rows = presses.map((p) => {
      const on = onsetAfter(p.ctxAtHandler - 0.02, p.ctxAtHandler + 0.12);
      return on === null
        ? null
        : {
            inputToSoundMs: (on - p.heard) * 1000,
            onsetMinusCurrentTimeMs: (on - p.ctxAtHandler) * 1000,
            handlerMs: p.handlerMs,
            aheadMs: p.aheadMs,
          };
    });
    const ok = rows.filter((r): r is NonNullable<typeof r> => r !== null);
    const stat = (xs: number[]) => ({ min: Math.min(...xs), mean: xs.reduce((a, b) => a + b, 0) / xs.length, max: Math.max(...xs) });
    const ol = (engine.ctx as AudioContext).outputLatency;
    return {
      presses: n,
      detected: ok.length,
      referenceHitOnsetErrorMs: refErrMs,
      inputToSoundMs: stat(ok.map((r) => r.inputToSoundMs)),
      handlerLagMs: stat(ok.map((r) => r.handlerMs)),
      aheadOfHeardMs: stat(ok.map((r) => r.aheadMs)),
      onsetMinusCurrentTimeMs: stat(ok.map((r) => r.onsetMinusCurrentTimeMs)),
      outputLatencyReportedMs: ol * 1000,
      baseLatencyMs: engine.ctx.baseLatency * 1000,
      quantumMs: (128 / sr) * 1000,
      estimateShownInReadoutMs: play.latency().meanTotal,
    };
  }

  const api = {
    measureHitDelay,
    click,
    fire,
    startPlayer,
    stopPlayer,
    play,
    playerLog,
    stats: () => play.stats(),
    /** auto-play across a script of {atSongSeconds, action} steps (pause/resume/restart/layout/theme) */
    async script(steps: { at: number; do: "pause" | "resume" | "restart" | "layout" | "theme"; arg?: string }[]) {
      const done: string[] = [];
      for (const st of steps) {
        if (st.do === "resume")
          await new Promise((r) => setTimeout(r, 400)); // real time: the song is frozen
        else while (engine.heardSongTime() < st.at || engine.phase === "idle") await new Promise((r) => setTimeout(r, 10));
        // the same events a user's clicks make: the shell's own buttons
        if (st.do === "pause") click("暫停");
        else if (st.do === "resume") click("繼續");
        else if (st.do === "restart") {
          click("暫停");
          await new Promise((r) => setTimeout(r, 300));
          click("重新開始");
          await new Promise((r) => setTimeout(r, 300));
        } else if (st.do === "layout") click(st.arg === "highway" ? "版面 鼓線" : "版面 公路");
        else if (st.do === "theme") click("主題");
        done.push(`${st.do}@${engine.heardSongTime().toFixed(2)}`);
      }
      return done;
    },
  };
  (window as unknown as { __p2: typeof api }).__p2 = api;
}
