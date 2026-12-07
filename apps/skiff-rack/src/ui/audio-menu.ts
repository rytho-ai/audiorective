import type { RackEngine } from "../engine/rack-engine";
import { SAMPLE_RATES } from "../engine/rack-engine";
import { SPECS } from "../modules/specs";
import { closePop, openPop } from "./menus";
import { esc } from "./html";
import { canPickOutput, listOutputDevices, pickOutput, sinkSupported } from "./audio-devices";
import { t } from "../i18n";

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

export const fmtRate = (hz: number) => `${hz / 1000} kHz`;

/** a new sample rate is a new AudioContext: stop a take, rebuild the engine, say what the browser gave (the audio popup and Settings both come here) */
export async function changeSampleRate(host: AudioMenuHost, hz: number) {
  const { engine } = host;
  host.say(t("audio.rate.switching", { rate: fmtRate(hz) }), 3000);
  await host.beforeRebuild();
  await engine.reopen(hz);
  host.say(
    engine.ctx.sampleRate === hz
      ? t("audio.rate.now", { rate: fmtRate(hz) })
      : t("audio.rate.refusedSay", { rate: fmtRate(hz), actual: fmtRate(engine.ctx.sampleRate) }),
    5000,
  );
}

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

  const cpuRows = () => {
    const rows = [...engine.cpuReport().modules].filter((m) => m.ms > 0).sort((a, b) => b.load - a.load);
    const top = Math.max(0.0001, rows[0]?.load ?? 0.0001);
    if (!rows.length) return `<div class="mute" style="padding:4px 0;">${esc(t("audio.cpu.none"))}</div>`;
    return (
      rows
        .slice(0, 9)
        .map(
          (m) =>
            `<div style="display:flex;align-items:center;gap:8px;height:19px;"><span style="width:92px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${SPECS[m.type].title} <span class="mute">${esc(m.id)}</span></span><span style="flex:1;height:6px;border-radius:3px;background:var(--ui-line);"><i style="display:block;height:6px;border-radius:3px;background:var(--ui-acc);width:${Math.max(2, (m.load / top) * 100).toFixed(0)}%"></i></span><span style="width:48px;text-align:right;font-variant-numeric:tabular-nums;">${(m.load * 100).toFixed(1)}%</span></div>`,
        )
        .join("") + (rows.length > 9 ? `<div class="mute" style="height:19px;">${esc(t("audio.cpu.more", { n: rows.length - 9 }))}</div>` : "")
    );
  };
  const underruns = () => {
    const ps = engine.playbackStats();
    return ps
      ? t("audio.underruns.count", { n: ps.underrunEvents, s: ps.seconds.toFixed(0) }) +
          (ps.underrunSeconds > 0 ? ` ${t("audio.underruns.lost", { ms: (ps.underrunSeconds * 1000).toFixed(0) })}` : "")
      : t("audio.underruns.none");
  };
  const paint = () => {
    const cur = engine.ctx.sampleRate;
    const chosen = engine.settings.sampleRate;
    const rep = engine.cpuReport();
    const lat = (engine.ctx as AudioContext).outputLatency;
    menu.innerHTML = `
      <div style="padding: 6px 10px 2px;"><span class="cap2">${esc(t("audio.rate"))}</span></div>
      ${SAMPLE_RATES.map(
        (hz) =>
          `<div class="mi${hz === cur ? " on" : ""}" data-rate="${hz}" role="menuitemradio" aria-checked="${hz === cur}"><span>${fmtRate(hz)}</span><span class="kbd">${hz === cur ? esc(t("audio.rate.running")) : chosen === hz ? esc(t("audio.rate.chosen")) : ""}</span></div>`,
      ).join("")}
      <div style="padding: 2px 10px 6px; font-size: 11.5px; font-weight: 500; color: var(--ui-mute); white-space: normal;">${esc(t("audio.rate.note"))}${chosen && chosen !== cur ? esc(" " + t("audio.rate.refused", { cur: fmtRate(cur), chosen: fmtRate(chosen) })) : ""}</div>
      <div class="rule"></div>
      <div style="padding: 6px 10px 2px;"><span class="cap2">${esc(t("audio.device"))}</span></div>
      ${
        sinkSupported(engine)
          ? [{ id: "", label: t("audio.device.default") }, ...devices]
              .map(
                (d) =>
                  `<div class="mi${d.id === engine.settings.sinkId ? " on" : ""}" data-sink="${esc(d.id)}" role="menuitemradio" aria-checked="${d.id === engine.settings.sinkId}"><span>${esc(d.label)}</span></div>`,
              )
              .join("") + (canPickOutput() ? `<div class="mi" data-act="pick"><span>${esc(t("audio.device.pick"))}</span></div>` : "")
          : `<div style="padding: 4px 10px 8px; font-size: 12.5px; font-weight: 500; white-space: normal;">${t("audio.device.unsupported", { api: "<code>setSinkId</code>" })}</div>`
      }
      ${hidden ? `<div style="padding: 2px 10px 6px; font-size: 11.5px; font-weight: 500; color: var(--ui-mute); white-space: normal;">${esc(t("audio.device.hidden"))}</div>` : ""}
      ${note || engine.sinkNote ? `<div style="padding: 2px 10px 6px; font-size: 12px; font-weight: 500; color: var(--ui-acc); white-space: normal;">${esc(note || engine.sinkNote || "")}</div>` : ""}
      <div class="rule"></div>
      <div style="padding: 6px 10px 2px; display: flex; justify-content: space-between;"><span class="cap2">${esc(t("audio.cpu.title"))}</span><span class="kbd" id="audio-load">${esc(t("audio.cpu.load", { pct: (rep.load * 100).toFixed(1) }))}</span></div>
      <div id="audio-cpu" style="padding: 0 10px; font-size: 12px; font-weight: 500;">${cpuRows()}</div>
      <div style="padding: 6px 10px 8px; font-size: 11.5px; font-weight: 500; color: var(--ui-mute); white-space: normal;">${esc(t("audio.cpu.note", { ms: ((128 / cur) * 1000).toFixed(2), rate: fmtRate(cur) }))}</div>
      <div class="mi" data-act="bench"><span>${esc(t("audio.bench"))}</span><span class="kbd" id="audio-bench">${esc(bench || t("audio.bench.hint"))}</span></div>
      <div class="rule"></div>
      <div class="mi" style="cursor: default;"><span>${esc(t("audio.underruns"))}</span><span class="kbd" id="audio-under">${underruns()}</span></div>
      <div class="mi" style="cursor: default;"><span>${esc(t("audio.latency"))}</span><span class="kbd">${lat ? `${(lat * 1000).toFixed(0)} ms` : esc(t("audio.latency.unknown"))}</span></div>`;
  };

  const loadDevices = async () => {
    ({ devices, hidden } = await listOutputDevices());
    paint();
  };

  menu.addEventListener("click", async (e) => {
    const el = e.target as HTMLElement;
    const rate = el.closest<HTMLElement>("[data-rate]")?.dataset.rate;
    const sink = el.closest<HTMLElement>("[data-sink]")?.dataset.sink;
    const act = el.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (rate) {
      if (Number(rate) === engine.ctx.sampleRate) return;
      closePop();
      await changeSampleRate(host, Number(rate));
    } else if (sink !== undefined) {
      note = (await engine.setSink(sink)) ?? "";
      paint();
    } else if (act === "bench") {
      const out = menu.querySelector("#audio-bench");
      if (out) out.textContent = t("audio.bench.running");
      bench = await wholeGraph(host.patch());
      const again = menu.querySelector("#audio-bench");
      if (again) again.textContent = bench;
    } else if (act === "pick") {
      note = await pickOutput(engine);
      await loadDevices();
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
    set("#audio-load", esc(t("audio.cpu.load", { pct: (rep.load * 100).toFixed(1) })));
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
  if (!out) return t("audio.bench.noOut");
  const time = async (sec: number) => {
    const t0 = performance.now();
    await renderPatch(structuredClone(patch), sec, [{ module: out.id, jack: "phones" }]);
    return (performance.now() - t0) / 1000;
  };
  await time(0.2); // warm-up: the first render compiles the worklets
  const a = await time(0.3),
    b = await time(5.3);
  return t("audio.bench.result", { pct: Math.max(0, ((b - a) / 5) * 100).toFixed(0) });
}
