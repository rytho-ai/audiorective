// Dev-only (?probe): an automated player that sends real KeyboardEvents, plus helpers for the P2 checks.
// Events are created and dispatched at a target performance.now() (spun to), so their own timeStamp is the press time;
// they go through the same window listener a keyboard uses.
import type { GameEngine } from "./engine/engine";
import type { Play } from "./engine/play";
import { SPB } from "./engine/song";
import type { Shell, DrumNote, HighwayNote } from "./shell";
import { AudioRecorder } from "@audiorective/recorder";

type Opts = { shiftMs?: number; skipHoldTail?: string | number; singleKeyBig?: string | number };

export function installPlayProbe(engine: GameEngine, shell: Shell, play: Play) {
  const fire = (type: "keydown" | "keyup", code: string) =>
    window.dispatchEvent(new KeyboardEvent(type, { code, key: code.slice(3).toLowerCase(), bubbles: true, cancelable: true }));
  const hc0 = () => engine.heardContextTime(0);
  /** performance.now() time at which the listener hears song time t */
  const perfOf = (songSeconds: number) => (engine.clock.timeline.beatToTime(songSeconds / SPB) - hc0()) * 1000;

  type Ev = { at: number; type: "keydown" | "keyup"; code: string; key: string };
  let timer: ReturnType<typeof setInterval> | null = null;
  const sent = new Set<string>();
  const log: { id: string; at: number; fired: number; type: string; code: string }[] = [];
  let enabled = false;

  function eventsFor(layout: "drum" | "highway", o: Opts): { id: string; evs: Ev[] }[] {
    const shift = (o.shiftMs ?? 0) / 1000;
    const out: { id: string; evs: Ev[] }[] = [];
    let alt = 0;
    if (layout === "drum") {
      for (const n of engine.charts.drum as DrumNote[]) {
        const keys = n.type === "centre" ? ["KeyF", "KeyJ"] : ["KeyD", "KeyK"];
        const single = String(o.singleKeyBig) === String(n.id);
        const use = n.big && !single ? keys : [keys[alt++ % 2]];
        out.push({ id: `d${n.id}`, evs: use.map((code) => ({ at: n.time + shift, type: "keydown", code, key: code })) });
        out[out.length - 1].evs.push(...use.map((code) => ({ at: n.time + shift + 0.05, type: "keyup" as const, code, key: code })));
      }
    } else {
      const codes = ["KeyD", "KeyF", "KeyJ", "KeyK", "KeyL"];
      for (const n of engine.charts.highway as HighwayNote[]) {
        const code = codes[n.lane];
        const evs: Ev[] = [{ at: n.time + shift, type: "keydown", code, key: code }];
        const rel = n.duration && String(o.skipHoldTail) === String(n.id) ? n.duration * 0.4 : (n.duration ?? 0.05);
        evs.push({ at: n.time + shift + rel, type: "keyup", code, key: code });
        out.push({ id: `h${n.id}`, evs });
      }
    }
    return out;
  }

  /** the perfect player: follows the active layout, presses at the heard time of each chart note (+ shift) */
  function startPlayer(o: Opts = {}) {
    stopPlayer();
    enabled = true;
    sent.clear();
    log.length = 0;
    const layoutOfPlan = new Map<string, "drum" | "highway">();
    const plans: Record<string, ReturnType<typeof eventsFor>> = {
      drum: eventsFor("drum", o),
      highway: eventsFor("highway", o),
    };
    const sig = (id: string, i: number) => `${id}#${i}`;
    timer = setInterval(() => {
      if (!enabled || engine.phase !== "playing") return;
      const layout = shell.getState().layout;
      const nowP = performance.now();
      for (const plan of plans[layout]) {
        plan.evs.forEach((ev, i) => {
          const key = sig(plan.id, i);
          if (sent.has(key)) return;
          const target = perfOf(ev.at);
          if (target > nowP + 35) return;
          if (target < nowP - 100) return sent.add(key); // far past (after a pause): leave it
          sent.add(key);
          layoutOfPlan.set(key, layout);
          setTimeout(
            () => {
              while (performance.now() < target);
              if (engine.phase !== "playing" || shell.getState().layout !== layout) {
                sent.delete(key); // the world changed under us: try again if it still applies
                return;
              }
              const before = performance.now();
              fire(ev.type, ev.code);
              log.push({ id: plan.id, at: target, fired: before, type: ev.type, code: ev.code });
            },
            Math.max(0, target - performance.now() - 25),
          );
        });
      }
    }, 8);
  }
  function stopPlayer() {
    enabled = false;
    if (timer) clearInterval(timer);
    timer = null;
  }
  engine.on("ended", stopPlayer);

  const click = (label: string) => {
    const b = [...document.querySelectorAll("button")].find(
      (x) => x.textContent?.replace(/\s+/g, "").includes(label.replace(/\s+/g, "")) && x.getClientRects().length > 0,
    );
    b?.click();
    return !!b;
  };
  engine.on("start", () => sent.clear());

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
    playerLog: log,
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
