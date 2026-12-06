import type { RackEngine } from "../engine/rack-engine";
import { SAMPLE_RATES } from "../engine/rack-engine";
import { SPECS } from "../modules/specs";
import { closePop, openPop } from "./menus";

/**
 * The audio popup (click the CPU readout): sample rate, output device, CPU per module and the browser's underrun count.
 * The design has no place for these settings, so it is built from the design's own popup parts (`.pop`, `.mi`, `.cap2`, `.rule`).
 */
export interface AudioMenuHost {
  engine: RackEngine;
  /** show a sentence in the rack's status line */
  say(text: string, ms?: number): void;
  /** the patch as it is now (for the whole-graph measurement) */
  patch(): import("../patch/patch").PatchData;
  /** called before the engine is rebuilt (the Record button stops a running take) */
  beforeRebuild(): Promise<void>;
}

const fmtRate = (hz: number) => `${hz / 1000} kHz`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function openAudioMenu(anchor: HTMLElement, host: AudioMenuHost) {
  closePop();
  const { engine } = host;
  const menu = document.createElement("div");
  menu.id = "audio-menu";
  menu.style.width = "340px";
  let devices: Array<{ id: string; label: string }> = [];
  let note = "";
  let hidden = false;
  let bench = "";
  let timer = 0;

  const sinkSupported = () => typeof (engine.ctx as AudioContext & { setSinkId?: unknown }).setSinkId === "function";

  const cpuRows = () => {
    const rows = [...engine.cpuReport().modules].filter((m) => m.ms > 0).sort((a, b) => b.load - a.load);
    const top = Math.max(0.0001, rows[0]?.load ?? 0.0001);
    if (!rows.length) return `<div class="mute" style="padding:4px 0;">Nothing is timed yet (start the sound).</div>`;
    return (
      rows
        .slice(0, 9)
        .map(
          (m) =>
            `<div style="display:flex;align-items:center;gap:8px;height:19px;"><span style="width:92px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${SPECS[m.type].title} <span class="mute">${esc(m.id)}</span></span><span style="flex:1;height:6px;border-radius:3px;background:var(--ui-line);"><i style="display:block;height:6px;border-radius:3px;background:var(--ui-acc);width:${Math.max(2, (m.load / top) * 100).toFixed(0)}%"></i></span><span style="width:48px;text-align:right;font-variant-numeric:tabular-nums;">${(m.load * 100).toFixed(1)}%</span></div>`,
        )
        .join("") + (rows.length > 9 ? `<div class="mute" style="height:19px;">and ${rows.length - 9} more</div>` : "")
    );
  };
  const underruns = () => {
    const ps = engine.playbackStats();
    return ps
      ? `${ps.underrunEvents} in ${ps.seconds.toFixed(0)} s${ps.underrunSeconds > 0 ? ` (${(ps.underrunSeconds * 1000).toFixed(0)} ms lost)` : ""}`
      : "not reported by this browser";
  };
  const paint = () => {
    const cur = engine.ctx.sampleRate;
    const chosen = engine.settings.sampleRate;
    const rep = engine.cpuReport();
    const lat = (engine.ctx as AudioContext).outputLatency;
    menu.innerHTML = `
      <div style="padding: 6px 10px 2px;"><span class="cap2">Sample rate</span></div>
      ${SAMPLE_RATES.map(
        (hz) =>
          `<div class="mi${hz === cur ? " on" : ""}" data-rate="${hz}" role="menuitemradio" aria-checked="${hz === cur}"><span>${fmtRate(hz)}</span><span class="kbd">${hz === cur ? "running" : chosen === hz ? "chosen" : ""}</span></div>`,
      ).join("")}
      <div style="padding: 2px 10px 6px; font-size: 11.5px; font-weight: 500; color: var(--ui-mute); white-space: normal;">Rebuilds the audio engine on a new context. The patch stays; sequencer steps, LFO phases and echo tails start over.${chosen && chosen !== cur ? ` The browser runs this context at ${fmtRate(cur)} (it refused ${fmtRate(chosen)}).` : ""}</div>
      <div class="rule"></div>
      <div style="padding: 6px 10px 2px;"><span class="cap2">Output device</span></div>
      ${
        sinkSupported()
          ? [{ id: "", label: "System default" }, ...devices]
              .map(
                (d) =>
                  `<div class="mi${d.id === engine.settings.sinkId ? " on" : ""}" data-sink="${esc(d.id)}" role="menuitemradio" aria-checked="${d.id === engine.settings.sinkId}"><span>${esc(d.label)}</span></div>`,
              )
              .join("") +
            ((navigator.mediaDevices as MediaDevices & { selectAudioOutput?: unknown })?.selectAudioOutput
              ? `<div class="mi" data-act="pick"><span>Choose another device&hellip;</span></div>`
              : "")
          : `<div style="padding: 4px 10px 8px; font-size: 12.5px; font-weight: 500; white-space: normal;">Not available here: this browser's AudioContext has no <code>setSinkId</code> (Firefox and Safari), so the sound goes to the system default device. Pick the device in the system sound settings.</div>`
      }
      ${hidden ? `<div style="padding: 2px 10px 6px; font-size: 11.5px; font-weight: 500; color: var(--ui-mute); white-space: normal;">The browser hides device names until it has audio permission; Choose another device asks for one.</div>` : ""}
      ${note || engine.sinkNote ? `<div style="padding: 2px 10px 6px; font-size: 12px; font-weight: 500; color: var(--ui-acc); white-space: normal;">${esc(note || engine.sinkNote || "")}</div>` : ""}
      <div class="rule"></div>
      <div style="padding: 6px 10px 2px; display: flex; justify-content: space-between;"><span class="cap2">CPU per module</span><span class="kbd" id="audio-load">${(rep.load * 100).toFixed(1)}% of one render thread</span></div>
      <div id="audio-cpu" style="padding: 0 10px; font-size: 12px; font-weight: 500;">${cpuRows()}</div>
      <div style="padding: 6px 10px 8px; font-size: 11.5px; font-weight: 500; color: var(--ui-mute); white-space: normal;">Each share is that module's worklet time per 128-sample block (${((128 / cur) * 1000).toFixed(2)} ms at ${fmtRate(cur)}), measured inside the worklet with a coarse clock: good for ranking, not for microseconds. Built-in nodes and the limiter cannot be timed.</div>
      <div class="mi" data-act="bench"><span>Measure the whole graph</span><span class="kbd" id="audio-bench">${bench || "5 s offline render"}</span></div>
      <div class="rule"></div>
      <div class="mi" style="cursor: default;"><span>Underruns</span><span class="kbd" id="audio-under">${underruns()}</span></div>
      <div class="mi" style="cursor: default;"><span>Output latency</span><span class="kbd">${lat ? `${(lat * 1000).toFixed(0)} ms` : "unknown"}</span></div>`;
  };

  const loadDevices = async () => {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      let n = 0;
      devices = all
        .filter((d) => d.kind === "audiooutput" && d.deviceId !== "default")
        .map((d) => ({ id: d.deviceId, label: d.label || `Output device ${++n}` }));
      hidden = all.some((d) => d.kind === "audiooutput" && d.deviceId !== "default" && !d.label);
    } catch {
      devices = [];
    }
    paint();
  };

  menu.addEventListener("click", async (e) => {
    const t = e.target as HTMLElement;
    const rate = t.closest<HTMLElement>("[data-rate]")?.dataset.rate;
    const sink = t.closest<HTMLElement>("[data-sink]")?.dataset.sink;
    const act = t.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (rate) {
      const hz = Number(rate);
      if (hz === engine.ctx.sampleRate) return;
      closePop();
      host.say(`Switching to ${fmtRate(hz)}: rebuilding the audio engine, the patch stays.`, 3000);
      await host.beforeRebuild();
      await engine.reopen(hz);
      host.say(
        engine.ctx.sampleRate === hz
          ? `Audio engine now runs at ${fmtRate(hz)}.`
          : `The browser would not run at ${fmtRate(hz)}; the engine runs at ${fmtRate(engine.ctx.sampleRate)}.`,
        5000,
      );
    } else if (sink !== undefined) {
      note = (await engine.setSink(sink)) ?? "";
      paint();
    } else if (act === "bench") {
      const el = menu.querySelector("#audio-bench");
      if (el) el.textContent = "rendering...";
      bench = await wholeGraph(host.patch());
      const again = menu.querySelector("#audio-bench");
      if (again) again.textContent = bench;
    } else if (act === "pick") {
      try {
        const d = await (navigator.mediaDevices as MediaDevices & { selectAudioOutput(): Promise<MediaDeviceInfo> }).selectAudioOutput();
        note = (await engine.setSink(d.deviceId)) ?? "";
        await loadDevices();
      } catch (err) {
        note = err instanceof Error ? err.message : String(err);
        paint();
      }
    }
  });

  paint();
  const r = anchor.getBoundingClientRect();
  openPop(menu, { x: Math.min(r.left - 120, innerWidth - 360), y: r.bottom + 8 }, () => clearInterval(timer));
  void loadDevices();
  timer = window.setInterval(() => {
    // only the live numbers change; the rows above are rebuilt by their own actions so a click is never lost to a repaint
    const rep = engine.cpuReport();
    const set = (id: string, html: string) => {
      const el = menu.querySelector(id);
      if (el) el.innerHTML = html;
    };
    set("#audio-cpu", cpuRows());
    set("#audio-load", `${(rep.load * 100).toFixed(1)}% of one render thread`);
    set("#audio-under", underruns());
  }, 700);
}

/**
 * The cost of the whole graph (worklets, built-in nodes, jack plumbing, the limiter), the one number the page cannot read live: the patch is rendered
 * offline on a fresh engine (a short render and a long one, so the fixed set-up cost drops out) and the wall time per second of audio is the load of one core.
 * It takes about 6 s of the main thread's attention and can glitch the live sound meanwhile.
 */
async function wholeGraph(patch: import("../patch/patch").PatchData): Promise<string> {
  const { renderPatch } = await import("../measure/offline");
  const out = patch.modules.find((m) => m.type === "out");
  if (!out) return "no OUT module";
  const time = async (sec: number) => {
    const t0 = performance.now();
    await renderPatch(structuredClone(patch), sec, [{ module: out.id, jack: "phones" }]);
    return (performance.now() - t0) / 1000;
  };
  await time(0.2); // warm-up: the first render compiles the worklets
  const a = await time(0.3),
    b = await time(5.3);
  return `${Math.max(0, ((b - a) / 5) * 100).toFixed(0)}% of real time on one core`;
}
