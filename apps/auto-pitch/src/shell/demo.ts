// DEV-ONLY DEMO DRIVER (loaded only with ?shelldemo). THIS IS NOT AN ENGINE.
// It makes no sound, creates no AudioContext, detects nothing and shifts nothing: it replays a made-up
// phrase as numbers so the shell can be looked at on its own. Do not use it as a starting point for the engine.
// Extra URL flags: ?autostart starts running at once. Every emitted event is also pushed to window.__shellEvents.
import { scaleMask } from "./scale";
import type { Shell } from "./types";

const PHRASE: [number, number][] = [
  [60, 0.6],
  [62, 0.5],
  [64, 0.6],
  [67, 0.7],
  [65, 0.5],
  [64, 0.5],
  [62, 0.5],
  [60, 0.9],
  [0, 0.7],
  [64, 0.5],
  [67, 0.5],
  [69, 0.7],
  [67, 0.5],
  [64, 0.5],
  [62, 0.5],
  [60, 1.0],
  [0, 0.8],
];

export function startDemo(shell: Shell) {
  const log: { event: string; payload: unknown }[] = [];
  (window as unknown as { __shellEvents: typeof log }).__shellEvents = log;
  for (const e of ["source", "stop", "key", "scale", "speed", "mix", "bypass"] as const) {
    shell.on(e, (payload) => {
      log.push({ event: e, payload });
      console.info("[shelldemo] event", e, payload);
    });
  }

  let timer = 0,
    t0 = 0;
  const nearest = (m: number) => {
    const { key, scale } = shell.getState(),
      mask = scaleMask(key, scale);
    let best = Math.round(m),
      bd = 1e9;
    for (let n = Math.floor(m) - 3; n <= Math.ceil(m) + 3; n++)
      if (mask[((n % 12) + 12) % 12] && Math.abs(n - m) < bd) {
        bd = Math.abs(n - m);
        best = n;
      }
    return best;
  };
  const noteAt = (t: number) => {
    const total = PHRASE.reduce((a, [, d]) => a + d, 0);
    let x = t % total;
    for (let i = 0; i < PHRASE.length; i++) {
      const [m, d] = PHRASE[i]!;
      if (x < d) return { m, i, x };
      x -= d;
    }
    return { m: 0, i: 0, x: 0 };
  };
  let glide: number | null = null;
  const tick = () => {
    const t = (performance.now() - t0) / 1000;
    const { m, i, x } = noteAt(t);
    shell.setInputLevel(m ? 0.45 + 0.3 * Math.sin(t * 9) ** 2 : 0.04);
    if (!m) {
      shell.pushPitch({ time: t, detectedMidi: null, targetMidi: null });
      shell.setNote(null);
      shell.setNeedles({ raw: null, corrected: null });
      glide = null;
      return;
    }
    const off = (((i * 37) % 60) - 30) / 100 + 0.05 * Math.sin(t * 5.6 * 2 * Math.PI) + 0.08 * Math.max(0, 1 - x * 8);
    const det = m + off;
    const tgt = nearest(det);
    const { speedMs, bypass } = shell.getState();
    const k = speedMs <= 0 ? 1 : 1 - Math.exp(-0.016 / (speedMs / 1000));
    glide = glide === null ? det : glide + ((bypass ? det : tgt) - glide) * k;
    const rawC = (det - tgt) * 100;
    shell.pushPitch({ time: t, detectedMidi: det, targetMidi: glide });
    shell.setNote({ detectedMidi: det, cents: rawC, targetMidi: tgt });
    shell.setNeedles({ raw: rawC, corrected: (glide - tgt) * 100 });
  };
  const start = () => {
    if (timer) return;
    t0 = performance.now();
    timer = window.setInterval(tick, 16);
    shell.setRunning(true);
    shell.setNumbers({
      before: { median: 17, p90: 42 },
      after: { median: 4, p90: 11 },
      latency: {
        totalMs: 21.4,
        parts: [
          { label: "Input", ms: null },
          { label: "Processing", ms: 10.7 },
          { label: "Output", ms: 10.7 },
        ],
        detail: "(Demo data, not measured) The browser cannot report input latency, so it shows as —.",
      },
    });
    shell.setFootnote("(Demo data)");
  };
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    shell.setRunning(false);
  };
  shell.on("source", (s) => {
    if (s === "mic") {
      stop();
      shell.showMessage(
        "denied",
        "Microphone permission was denied. Allow the microphone in the address bar and try again, or use the test voice first.",
      );
    } else {
      shell.clearMessage();
      start();
    }
  });
  shell.on("stop", stop);
  if (new URLSearchParams(location.search).has("autostart")) {
    shell.setSource("test");
    start();
  }
}
