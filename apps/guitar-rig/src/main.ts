import { effect } from "@audiorective/core";
import { createRig } from "./shell";
import { startEngine, type LiveEngine } from "./engine/live";
import { linToDb } from "./engine/dsp";
import { connectRigMcp } from "./mcp";
import { setupPresets } from "./presets-ui";
import { Board } from "./engine/board";
import type { PedalType } from "./engine/pedals";

const rig = createRig(document.getElementById("root")!);

rig.setMeter("in", -Infinity);
rig.setMeter("out", -Infinity);
rig.setLatency({ input: null, processing: null, output: null });
rig.setInputStatus("Test source", "info");

function describeError(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone permission denied: allow the microphone in the browser's address bar and try again. The test source still works.";
    case "NotFoundError":
      return "No input device found: plug in a microphone or audio interface. The test source still works.";
    case "NotReadableError":
      return "The input device is unavailable (it may be in use by another app). The test source still works.";
    case "OverconstrainedError":
      return "The selected input device was not found (it may be unplugged). The test source still works.";
    default:
      return `Could not open the input: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function refreshDevices(): Promise<void> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const inputs = all.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
    rig.setInputDevices(inputs.map((d, i) => ({ id: d.deviceId, label: d.label || `Input device ${i + 1}` })));
  } catch {
    /* no mediaDevices (insecure page): the picker keeps only the system default */
  }
}

function flag(v: boolean | undefined): string {
  return v === true ? "on" : v === false ? "off" : "not reported";
}

async function main(): Promise<void> {
  const e: LiveEngine = await startEngine();
  const { context, rig: audio, app } = e;
  const wake = () => app.core.resume();
  app.core.autoStart(document);

  // ---- latency readout: each part measured or read from the platform ---------------------------------------
  function latencyParts() {
    const sr = context.sampleRate;
    const live = audio.source.value === "live";
    const s = audio.live?.settings ?? null;
    const reported = (s as (MediaTrackSettings & { latency?: number }) | null)?.latency;
    const input = live ? (typeof reported === "number" ? reported * 1000 : null) : 0; // test source is made inside the graph
    const processing = (app.core.latency.value / sr) * 1000;
    const hasOut = typeof context.outputLatency === "number";
    const output = hasOut ? (context.baseLatency + context.outputLatency) * 1000 : null;
    return { input, processing, output };
  }
  function showLatency() {
    rig.setLatency(latencyParts());
  }
  effect(() => {
    void app.core.latency.value;
    void audio.source.value;
    void audio.live?.cells.settings.value;
    showLatency();
  });
  setInterval(showLatency, 1000);

  // ---- meters ----------------------------------------------------------------------------------------------
  const frame = () => {
    rig.setMeter("in", linToDb(e.inMeter.peak));
    rig.setMeter("out", linToDb(e.outMeter.peak));
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // ---- tuner: the dry input -> LivePitch -> the shell's tuner card ---------------------------------------------------------------
  const tuner = audio.tuner!; // built with hold: 1.2, so the last note stays on the card for a second after the string stops
  effect(() => {
    const r = tuner.cells.reading.value;
    rig.setTuner(r.voiced ? { note: r.note, hz: r.hz, cents: r.cents } : null);
  });

  // ---- shell events -> engine ------------------------------------------------------------------------------
  // pedals: one EffectChain; every edit goes through a queue so an add (which awaits the pedal's worklet) lands before a later move
  const board = new Board(context, audio.pedals);
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };
  const knobsOf = (id: string): Record<string, number> => {
    const p = rig.getState().pedals[id];
    return p ? Object.fromEntries(Object.entries(p.knobs).map(([n, k]) => [n, k.value])) : {};
  };
  const addPedal = async (id: string, type: PedalType, at: number): Promise<void> => {
    const fx = await board.prepare(type, knobsOf(id));
    board.add(id, fx, at, rig.getState().pedals[id]?.on === false);
  };
  rig.on("chain", (c) =>
    enqueue(async () => {
      const ch = c.change;
      if (ch.kind === "add") await addPedal(ch.id, ch.type as PedalType, ch.at);
      else if (ch.kind === "remove") board.remove(ch.id);
      else board.move(ch.id, ch.to);
      return true;
    }),
  );
  rig.on("bypass", (b) => {
    board.bypass(b.id, b.bypassed);
  });
  rig.on("knob", (k) => {
    if (k.target !== "amp") {
      const type = rig.getState().pedals[k.target]?.type as PedalType | undefined;
      if (type) board.knob(k.target, type, k.name, k.value);
      return;
    }
    const p = audio.amp.params as Record<string, { value: number } | undefined>;
    const param = p[k.name];
    if (param) param.value = k.value;
  });
  rig.on("mic", (m) => {
    audio.cab.params.position.value = m.position;
  });
  rig.on("pluck", async () => {
    await wake();
    audio.test.pluck();
  });
  rig.on("riff", async (r) => {
    await wake();
    audio.test.setRiff(r.on);
  });

  async function openLive(deviceId: string | null): Promise<boolean> {
    if (!audio.live) return false;
    try {
      const s = await audio.live.open(deviceId);
      void refreshDevices();
      const ok = s.echoCancellation === false && s.noiseSuppression === false && s.autoGainControl === false;
      rig.setInputStatus(
        `${ok ? "Guitar input open" : "Input open, but the browser did not turn off voice processing"}: echo cancellation ${flag(s.echoCancellation)} · noise suppression ${flag(s.noiseSuppression)} · auto gain ${flag(s.autoGainControl)}`,
        ok ? "ok" : "warn",
      );
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return false;
      rig.setInputStatus(describeError(error), "error");
      return false;
    }
  }

  rig.on("input", async (i) => {
    await wake();
    if (i.changed === "gain") {
      audio.stage.params.gain.value = i.gain;
    } else if (i.changed === "gate") {
      audio.stage.params.threshold.value = i.gate;
    } else if (i.changed === "source") {
      if (i.source === "live") {
        if (!(await openLive(i.deviceId))) return false;
        audio.source.value = "live";
      } else {
        audio.source.value = "test";
        audio.live?.close();
        rig.setInputStatus("Test source", "info");
      }
    } else if (i.changed === "device" && i.source === "live") {
      if (!(await openLive(i.deviceId))) return false;
    }
    return true;
  });

  // an unplugged or revoked device: say so, go back to the test source, keep everything else running
  if (audio.live) {
    effect(() => {
      if (audio.live!.cells.state.value === "ended") {
        audio.source.value = "test";
        const cur = rig.getState().input;
        rig.setInput({ source: "test", deviceId: cur.deviceId, gain: cur.gain, gate: cur.gate });
        rig.setInputStatus(
          "Input device disconnected (unplugged or permission revoked). Switched back to the test source; everything else works as before.",
          "warn",
        );
        audio.live!.close();
        void refreshDevices();
      }
    });
  }
  navigator.mediaDevices?.addEventListener?.("devicechange", () => void refreshDevices());
  void refreshDevices();

  // presets and scenes: enable the shell's disabled controls, then start from the saved session (or the first preset)
  const presets = setupPresets({ rig, audio, board, enqueue });
  await presets.init();

  // agent tools: only with ?mcp (see MCP.md)
  connectRigMcp({ rig, e, presets, wake });
}

void main();
