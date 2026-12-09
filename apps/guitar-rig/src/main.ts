import { effect } from "@audiorective/core";
import { createRig } from "./shell";
import { exam } from "./engine/measure";
import { examPedals } from "./engine/measure-pedals";
import { startEngine, type LiveEngine } from "./engine/live";
import { linToDb } from "./engine/dsp";
import { Board } from "./engine/board";
import { createLiveCapture } from "./engine/liveCapture";
import type { PedalType } from "./engine/pedals";

const rig = createRig(document.getElementById("root")!);
(window as unknown as { rig: typeof rig }).rig = rig;

rig.setMeter("in", -Infinity);
rig.setMeter("out", -Infinity);
rig.setLatency({ input: null, processing: null, output: null });
rig.setInputStatus("測試音源", "info");

function describeError(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "麥克風權限被拒絕：請在瀏覽器網址列允許麥克風後再試。測試音源仍可使用。";
    case "NotFoundError":
      return "找不到輸入裝置：請接上麥克風或音訊介面。測試音源仍可使用。";
    case "NotReadableError":
      return "輸入裝置無法使用（可能被其他程式占用）。測試音源仍可使用。";
    case "OverconstrainedError":
      return "找不到選定的輸入裝置（可能已拔除）。測試音源仍可使用。";
    default:
      return `無法開啟輸入：${error instanceof Error ? error.message : String(error)}`;
  }
}

async function refreshDevices(): Promise<void> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const inputs = all.filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
    rig.setInputDevices(inputs.map((d, i) => ({ id: d.deviceId, label: d.label || `輸入裝置 ${i + 1}` })));
  } catch {
    /* no mediaDevices (insecure page): the picker keeps only the system default */
  }
}

function flag(v: boolean | undefined): string {
  return v === true ? "開" : v === false ? "關" : "未回報";
}

async function main(): Promise<void> {
  const e: LiveEngine = await startEngine();
  const { context, rig: audio, app } = e;
  const wake = () => app.core.resume();
  app.core.autoStart(document);
  (window as unknown as { engine: LiveEngine }).engine = e;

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

  // ---- shell events -> engine ------------------------------------------------------------------------------
  const cap = createLiveCapture(e);
  (window as unknown as { examLive: typeof cap }).examLive = cap;
  rig.on("chain", (c) => void cap.log(`chain:${c.change.kind}:${c.change.id}`));
  rig.on("bypass", (b) => void cap.log(`bypass:${b.id}:${b.bypassed ? "off" : "on"}`));

  // pedals: one EffectChain; every edit goes through a queue so an add (which awaits the pedal's worklet) lands before a later move
  const board = new Board(context, audio.pedals);
  (window as unknown as { board: Board }).board = board;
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
        `${ok ? "吉他輸入已開啟" : "輸入已開啟，但瀏覽器沒有關掉語音處理"}：回音消除 ${flag(s.echoCancellation)} · 降噪 ${flag(s.noiseSuppression)} · 自動增益 ${flag(s.autoGainControl)}`,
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
        rig.setInputStatus("測試音源", "info");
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
        rig.setInputStatus("輸入裝置已斷開（拔除或權限被收回）。已切回測試音源，其餘功能照常。", "warn");
        audio.live!.close();
        void refreshDevices();
      }
    });
  }
  navigator.mediaDevices?.addEventListener?.("devicechange", () => void refreshDevices());
  void refreshDevices();

  // starting values from the shell (it may restore knob positions) -> engine
  const st = rig.getState();
  st.chain.forEach((c, i) => void enqueue(() => addPedal(c.id, c.type as PedalType, i)));
  for (const [name, k] of Object.entries(st.amp)) {
    const param = (audio.amp.params as Record<string, { value: number } | undefined>)[name];
    if (param) param.value = k.value;
  }
  audio.cab.params.position.value = st.mic.position;
  audio.stage.params.gain.value = st.input.gain;
  audio.stage.params.threshold.value = st.input.gate;
}

(window as unknown as { exam: typeof exam }).exam = exam;
(window as unknown as { examPedals: typeof examPedals }).examPedals = examPedals;
void main();
