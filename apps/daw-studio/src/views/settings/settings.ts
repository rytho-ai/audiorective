// Settings panel (side 設定): ten sections over the settings store. Everything here reads and writes
// `settings` cells, so a change takes effect at once and the same value shown elsewhere (record popover,
// snap pill, follow button) is the same cell. Nothing here is saved in the song file.
import { cell, effect, untracked } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { settings, type MidiPickup, type VelocityCurve } from "../../settings";
import { SNAP_STEPS } from "../../layout";
import { latencyParts } from "../../audible-position";
import { listOutputs, setOutputDevice, supportsPicker, supportsSink } from "../../audio-output";
import { midiService } from "../../midi/service";
import { confirmDialog, toast } from "../../io/toast";
import { currentFileIo } from "../../io";
import { prettyShortcut } from "../../io/help";
import { recordPhase } from "../record/state";
import { clampRowH, MAX_ROW_H, MIN_ROW_H } from "../arrange/track-height";
import { isBuiltinBundle, trustBundle, trustedBundleUrls, untrustBundle } from "../devices/webclap";
import { validateBundle } from "../devices/webclap-card";
import { t } from "../../i18n";
import { catalog } from "@audiorective/analysis";
import { DEFAULT_MODEL_URL } from "../wave/beat-analysis";
import { mcpRows } from "./mcp";
import { numberField, row, select, seg, slider, themePicker, toggle } from "./controls";
import "./settings.css";

const SECTIONS: Array<[string, () => string]> = [
  ["general", () => t("settings.section.general")],
  ["audio", () => t("settings.section.audio")],
  ["record", () => t("settings.section.record")],
  ["midi", () => t("settings.section.midi")],
  ["metronome", () => t("settings.section.metronome")],
  ["edit", () => t("settings.section.edit")],
  ["files", () => t("settings.section.files")],
  ["export", () => t("settings.section.export")],
  ["analysis", () => t("settings.section.analysis")],
  ["mcp", () => t("settings.section.mcp")],
  ["plugins", () => t("settings.section.plugins")],
  ["shortcuts", () => t("settings.section.shortcuts")],
];

export function mountSettings(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const el = h("div", { class: "st", "data-role": "settings" });
  root.append(el);

  const body = h("div", { class: "st-body", "data-role": "settings-body" });
  const navButtons = SECTIONS.map(([id, label]) =>
    h("button", {
      class: "pill sm",
      "data-nav": id,
      text: label(),
      onclick: () => {
        body.querySelector<HTMLElement>(`[data-section="${id}"]`)?.scrollIntoView({ block: "start", behavior: "auto" });
      },
    }),
  );
  el.append(
    h(
      "div",
      { class: "st-head" },
      h("strong", {}, t("settings.title")),
      h("span", { class: "st-sub" }, t("settings.sub")),
      h("span", { class: "spacer" }),
      h(
        "button",
        { class: "icon-btn sm", "aria-label": t("settings.close"), "data-role": "settings-close", onclick: () => (app.ui.side.value = "none") },
        "×",
      ),
    ),
    h("div", { class: "st-nav" }, ...navButtons),
    body,
  );

  body.append(
    general(d),
    audio(d, app),
    record(d),
    midi(d, app),
    metronome(d),
    edit(d),
    files(d, app),
    exportSection(d, app),
    analysisSection(d),
    wrap("mcp", ...mcpRows(d)),
    plugins(d, app),
    shortcuts(app),
  );

  // the nav chip of the section under the top edge is pressed
  const spy = () => {
    const top = body.getBoundingClientRect().top + 40;
    let current = SECTIONS[0]![0];
    for (const [id] of SECTIONS) {
      const s = body.querySelector<HTMLElement>(`[data-section="${id}"]`);
      if (s && s.getBoundingClientRect().top <= top) current = id;
    }
    navButtons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.nav === current)));
  };
  body.addEventListener("scroll", spy, { passive: true });
  spy();
  d.add(() => body.removeEventListener("scroll", spy));

  // another part of the app asked for one section. Only the body scrolls: scrollIntoView would also move the panel while it slides in
  d.add(
    effect(() => {
      const wanted = app.ui.settingsSection.value;
      const section = wanted && body.querySelector(`[data-section="${wanted.id}"]`);
      if (section) body.scrollTop += section.getBoundingClientRect().top - body.getBoundingClientRect().top;
    }),
  );
  d.add(() => (app.ui.settingsSection.value = null));

  return () => {
    d.run();
    el.remove();
  };
}

type Disposer = ReturnType<typeof disposer>;

function wrap(id: string, ...rows: Array<HTMLElement | null>): HTMLElement {
  return h("section", { class: "st-sec", "data-section": id }, h("div", { class: "section-label" }, SECTIONS.find(([k]) => k === id)![1]()), ...rows);
}

// ------------------------------------------------------------------ 1. 一般
function general(d: Disposer): HTMLElement {
  return wrap(
    "general",
    row(
      t("settings.language"),
      seg(
        d,
        settings.language,
        [
          ["zh-Hant", "Traditional Chinese"],
          ["en", "English"],
        ],
        "language",
      ),
      t("settings.language.note"),
    ),
    row(t("settings.theme"), themePicker(d, settings.theme), t("settings.theme.note")),
    row(
      t("settings.reduceMotion"),
      seg(
        d,
        settings.reduceMotion,
        [
          ["system", t("settings.reduceMotion.system")],
          ["on", t("settings.on")],
          ["off", t("settings.off")],
        ],
        "reduce-motion",
      ),
      t("settings.reduceMotion.note"),
    ),
  );
}

// ------------------------------------------------------------------ 2. 音訊
function audio(d: Disposer, app: App): HTMLElement {
  const ctx = app.ctx;
  const devices = cell<MediaDeviceInfo[]>([]);
  const refreshDevices = async () => void (devices.value = await listOutputs());
  void refreshDevices();
  navigator.mediaDevices?.addEventListener?.("devicechange", refreshDevices);
  d.add(() => navigator.mediaDevices?.removeEventListener?.("devicechange", refreshDevices));

  const out = h("div", { class: "st-ctl" });
  if (!supportsSink(ctx)) {
    out.append(h("span", { class: "st-warn", "data-role": "sink-unsupported" }, t("settings.audio.sinkUnsupported")));
  } else {
    const sel = h("select", { class: "st-select", "data-setting": "audio-output" }) as HTMLSelectElement;
    sel.addEventListener("change", async () => {
      try {
        await setOutputDevice(ctx, sel.value);
        toast(t("settings.audio.switched"), "ok");
      } catch (err) {
        toast(t("settings.audio.switchFailed", { error: err instanceof Error ? err.message : String(err) }), "error", 5000);
        sel.value = settings.audioOutputId.value;
      }
    });
    d.add(
      effect(() => {
        const list = devices.value;
        const cur = settings.audioOutputId.value;
        sel.replaceChildren(
          h("option", { value: "", text: t("settings.audio.systemDefault") }),
          ...list
            .filter((x) => x.deviceId && x.deviceId !== "default")
            .map((x, i) => h("option", { value: x.deviceId, text: x.label || t("settings.audio.outputN", { n: i + 1 }) })),
        );
        sel.value = Array.from(sel.options).some((o) => o.value === cur) ? cur : "";
      }),
    );
    out.append(sel);
    if (supportsPicker()) {
      out.append(
        h("button", {
          class: "pill sm",
          "data-role": "pick-output",
          text: t("settings.audio.pick"),
          title: t("settings.audio.pickTitle"),
          onclick: async () => {
            try {
              const picked = await (navigator.mediaDevices as unknown as { selectAudioOutput(): Promise<MediaDeviceInfo> }).selectAudioOutput();
              await refreshDevices();
              await setOutputDevice(ctx, picked.deviceId);
            } catch (err) {
              if (!(err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError")))
                toast(t("settings.audio.pickFailed", { error: err instanceof Error ? err.message : String(err) }), "error", 5000);
            }
          },
        }),
      );
    }
  }

  const rate = h("span", { class: "st-value", "data-role": "sample-rate" }, `${ctx.sampleRate} Hz`);
  const lat = h("span", { class: "st-value", "data-role": "output-latency" });
  const warn = h("div", { class: "st-note st-warn", "data-role": "latency-warn", hidden: "" });
  const tick = () => {
    const p = latencyParts(app);
    const out = Math.round((p.base + p.out) * 1000);
    lat.textContent =
      p.out > 0 || p.base > 0
        ? t("settings.audio.latencyValue", { total: out, base: (p.base * 1000).toFixed(1), out: (p.out * 1000).toFixed(1) })
        : t("settings.audio.latencyUnknown");
    warn.hidden = out < 120;
    warn.textContent = out >= 120 ? t("settings.audio.latencyWarn") : "";
  };
  untracked(tick);
  const timer = window.setInterval(() => untracked(tick), 700);
  d.add(() => clearInterval(timer));

  return wrap(
    "audio",
    row(t("settings.audio.output"), out, supportsSink(ctx) ? t("settings.audio.output.note") : undefined),
    row(t("settings.audio.sampleRate"), rate, t("settings.audio.sampleRate.note")),
    row(t("settings.audio.latency"), lat, t("settings.audio.latency.note")),
    row("", warn),
  );
}

// ------------------------------------------------------------------ 3. 錄音
function record(d: Disposer): HTMLElement {
  return wrap(
    "record",
    row(
      t("settings.record.latency"),
      numberField(d, settings.recordLatencyMs, { min: 0, max: 500, step: 1, unit: "ms", name: "record-latency" }),
      t("settings.record.latency.note"),
    ),
    row(
      t("settings.record.countIn"),
      seg(
        d,
        settings.countInBars,
        [
          [0, t("settings.record.countIn.none")],
          [1, t("settings.record.countIn.bars", { n: 1 })],
          [2, t("settings.record.countIn.bars", { n: 2 })],
          [4, t("settings.record.countIn.bars", { n: 4 })],
        ],
        "count-in",
      ),
      t("settings.record.countIn.note"),
    ),
    row(t("settings.record.keepTakes"), toggle(d, settings.keepLoopTakes, "keep-loop-takes"), t("settings.record.keepTakes.note")),
    row(
      t("settings.record.input"),
      seg(
        d,
        settings.defaultInput,
        [
          ["mic", t("settings.record.input.mic")],
          ["test", t("settings.record.input.test")],
        ],
        "default-input",
      ),
      t("settings.record.input.note"),
    ),
  );
}

// ------------------------------------------------------------------ 4. MIDI 裝置
const curves = (): ReadonlyArray<readonly [VelocityCurve, string]> => [
  ["linear", t("settings.midi.curve.linear")],
  ["soft", t("settings.midi.curve.soft")],
  ["hard", t("settings.midi.curve.hard")],
];

const pickups = (): ReadonlyArray<readonly [MidiPickup, string]> => [
  ["jump", t("settings.midi.pickup.jump")],
  ["pickup", t("settings.midi.pickup.pickup")],
];

function midi(d: Disposer, app: App): HTMLElement {
  const svc = midiService(app);

  // permission
  const allow = h("button", { class: "pill sm", "data-role": "midi-allow", onclick: () => void svc.request() }, t("settings.midi.allow"));
  const status = h("div", { class: "st-note", "data-role": "midi-status" });
  d.add(
    effect(() => {
      const s = svc.status.value;
      status.textContent = t(svc.note.value.id, svc.note.value.params);
      status.dataset.state = s;
      allow.disabled = s === "granted" || s === "requesting";
      allow.textContent =
        s === "granted" ? t("settings.midi.allowed") : s === "requesting" ? t("settings.midi.requesting") : t("settings.midi.allow");
      allow.classList.toggle("on", s !== "granted"); // the one action of this row: orange until it is done
      status.classList.toggle("st-warn", s === "denied" || s === "unsupported" || s === "error");
    }),
  );

  // ports
  const list = h("div", { class: "st-ports", "data-role": "midi-ports" });
  d.add(
    effect(() => {
      const ports = svc.ports.value;
      const off = new Set(settings.midiDisabledPorts.value);
      if (!ports.length) {
        list.replaceChildren(
          h("div", { class: "st-empty" }, svc.status.value === "granted" ? t("settings.midi.noPorts") : t("settings.midi.needAllow")),
        );
        return;
      }
      list.replaceChildren(
        ...ports.map((p) => {
          const on = !off.has(p.id);
          const led = h("span", { class: "st-led", "data-led": p.id });
          const act = h("span", { class: "st-act", "data-act": p.id });
          return h(
            "div",
            { class: `st-port${on ? "" : " off"}`, "data-port": p.id, "data-kind": p.kind },
            p.kind === "input" ? led : h("span", { class: "st-led none" }),
            h(
              "span",
              { class: "st-pname" },
              h("b", {}, p.name),
              h(
                "small",
                {},
                `${p.kind === "input" ? t("settings.midi.kindInput") : t("settings.midi.kindOutput")}${p.manufacturer ? ` · ${p.manufacturer}` : ""}`,
              ),
            ),
            p.kind === "input" ? act : null,
            h("button", {
              class: "pill sm st-toggle",
              role: "switch",
              "aria-pressed": String(on),
              "aria-checked": String(on),
              "data-role": "port-toggle",
              text: on ? t("settings.midi.portOn") : t("settings.midi.portOff"),
              onclick: () => svc.setEnabled(p.id, !on),
            }),
          );
        }),
      );
    }),
  );
  // activity lights: the last note + velocity (or CC), and a short flash per message
  const lastAt = new Map<string, number>();
  const timers = new Map<string, number>();
  d.add(
    effect(() => {
      const act = svc.activity.value;
      untracked(() => {
        for (const [id, a] of Object.entries(act)) {
          const text = list.querySelector<HTMLElement>(`[data-act="${CSS.escape(id)}"]`);
          if (text) {
            text.textContent = a.text;
            text.classList.toggle("filtered", a.filtered);
          }
          if (lastAt.get(id) === a.at) continue;
          lastAt.set(id, a.at);
          const led = list.querySelector<HTMLElement>(`[data-led="${CSS.escape(id)}"]`);
          if (!led) continue;
          led.classList.add("lit");
          clearTimeout(timers.get(id));
          timers.set(
            id,
            window.setTimeout(() => led.classList.remove("lit"), 180),
          );
        }
      });
    }),
  );
  d.add(() => timers.forEach((t) => clearTimeout(t)));

  // routing
  const route = h("select", { class: "st-select", "data-setting": "midi-route" }) as HTMLSelectElement;
  route.addEventListener("change", () => (settings.midiRoute.value = route.value));
  d.add(
    effect(() => {
      void app.project.cells.revision.value;
      const tracks = app.project.tracks.filter((tr) => tr.kind === "midi");
      const cur = settings.midiRoute.value;
      route.replaceChildren(
        h("option", { value: "follow", text: t("settings.midi.routeFollow") }),
        ...tracks.map((tr) => h("option", { value: tr.id, text: t("settings.midi.routeFixed", { name: tr.name }) })),
      );
      route.value = cur === "follow" || tracks.some((tr) => tr.id === cur) ? cur : "follow";
    }),
  );
  const channel = h("select", { class: "st-select", "data-setting": "midi-channel" }) as HTMLSelectElement;
  channel.append(
    h("option", { value: "0", text: t("settings.midi.allChannels") }),
    ...Array.from({ length: 16 }, (_, i) => h("option", { value: String(i + 1), text: t("settings.midi.channelN", { n: i + 1 }) })),
  );
  channel.addEventListener("change", () => (settings.midiChannel.value = Number(channel.value)));
  d.add(effect(() => void (channel.value = String(settings.midiChannel.value))));

  // bindings
  const bindings = h("div", { class: "st-binds", "data-role": "midi-bindings" });
  d.add(
    effect(() => {
      const all = settings.midiBindings.value;
      const learning = svc.learning.value;
      void app.project.cells.revision.value;
      bindings.replaceChildren(
        ...(all.length
          ? all.map((b) =>
              h(
                "div",
                { class: "st-bind", "data-binding": b.key },
                h("span", { class: "st-bname" }, b.label),
                h("span", { class: "st-bcc" }, t("settings.midi.bindingInfo", { cc: b.cc, channel: b.channel + 1 })),
                h(
                  "button",
                  {
                    class: "icon-btn sm",
                    "aria-label": t("settings.midi.deleteBinding", { label: b.label }),
                    "data-role": "binding-delete",
                    onclick: () => svc.removeBinding(b),
                  },
                  "×",
                ),
              ),
            )
          : [h("div", { class: "st-empty" }, t("settings.midi.noBindings"))]),
        ...(learning ? [h("div", { class: "st-note st-learning" }, t("settings.midi.learning", { label: learning.label }))] : []),
      );
    }),
  );

  return wrap(
    "midi",
    row(t("settings.midi.connection"), allow, undefined, { "data-role": "midi-allow-row" }),
    row("", status),
    list,
    row(t("settings.midi.channel"), channel, t("settings.midi.channel.note")),
    row(t("settings.midi.route"), route, t("settings.midi.route.note")),
    row(t("settings.midi.velocity"), seg(d, settings.velocityCurve, curves(), "velocity-curve"), t("settings.midi.velocity.note")),
    h("div", { class: "st-sub2" }, t("settings.midi.bindingsTitle")),
    row(t("settings.midi.pickup"), seg(d, settings.midiPickup, pickups(), "midi-pickup"), t("settings.midi.pickup.note")),
    bindings,
  );
}

// ------------------------------------------------------------------ 5. 節拍器
function metronome(d: Disposer): HTMLElement {
  return wrap(
    "metronome",
    row(
      t("settings.metro.volume"),
      slider(d, settings.metronomeVolume, { min: 0, max: 1, step: 0.05, name: "metronome-volume", format: (v) => `${Math.round(v * 100)}%` }),
      t("settings.metro.volume.note"),
    ),
    row(t("settings.metro.accent"), toggle(d, settings.metronomeAccent, "metronome-accent"), t("settings.metro.accent.note")),
    row(
      t("settings.metro.onlyRec"),
      toggle(d, settings.metronomeOnlyRecording, "metronome-only-recording", [t("settings.yes"), t("settings.no")]),
      t("settings.metro.onlyRec.note"),
    ),
  );
}

// ------------------------------------------------------------------ 6. 編輯
function edit(d: Disposer): HTMLElement {
  const snap = h("select", { class: "st-select", "data-setting": "default-snap" }) as HTMLSelectElement;
  for (const s of SNAP_STEPS) snap.append(h("option", { value: String(s.beats), text: s.label }));
  snap.addEventListener("change", () => (settings.defaultSnap.value = Number(snap.value)));
  d.add(effect(() => void (snap.value = String(settings.defaultSnap.value))));
  const rowH = numberField(d, settings.defaultRowHeight, { min: MIN_ROW_H, max: MAX_ROW_H, step: 4, unit: "px", name: "default-row-height" });
  rowH.querySelector("input")!.addEventListener("change", () => (settings.defaultRowHeight.value = clampRowH(settings.defaultRowHeight.value)));
  return wrap(
    "edit",
    row(t("settings.edit.snap"), snap, t("settings.edit.snap.note")),
    row(t("settings.edit.follow"), toggle(d, settings.followPlayhead, "follow-playhead"), t("settings.edit.follow.note")),
    row(t("settings.edit.rowHeight"), rowH, t("settings.edit.rowHeight.note")),
    row(t("settings.edit.confirmDelete"), toggle(d, settings.confirmDelete, "confirm-delete"), t("settings.edit.confirmDelete.note")),
  );
}

// ------------------------------------------------------------------ 7. 檔案
const intervals = (): ReadonlyArray<{ value: number; label: string }> => [
  { value: 0.3, label: t("settings.files.int.instant") },
  { value: 5, label: t("settings.files.int.sec", { n: 5 }) },
  { value: 15, label: t("settings.files.int.sec", { n: 15 }) },
  { value: 60, label: t("settings.files.int.sec", { n: 60 }) },
];

interface OpfsSize {
  total: number;
  /** Left by an earlier session: nothing open can be using them. */
  stale: number;
  staleNames: string[];
  files: number;
}

async function takesDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle("audiorective-takes");
  } catch {
    return null;
  }
}

async function measureTakes(): Promise<OpfsSize> {
  const out: OpfsSize = { total: 0, stale: 0, staleNames: [], files: 0 };
  const dir = (await takesDir()) as (FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> }) | null;
  if (!dir) return out;
  for await (const handle of dir.values()) {
    if (handle.kind !== "file") continue;
    const file = await (handle as FileSystemFileHandle).getFile().catch(() => undefined);
    if (!file) continue;
    out.files++;
    out.total += file.size;
    if (file.lastModified < performance.timeOrigin) {
      out.stale += file.size;
      out.staleNames.push(handle.name);
    }
  }
  return out;
}

const mb = (n: number) => (n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

function files(d: Disposer, app: App): HTMLElement {
  const interval = select(d, settings.autosaveSeconds, intervals(), "autosave-seconds", Number);
  d.add(effect(() => void (interval.disabled = !settings.autosaveOn.value)));
  const clear = h("button", {
    class: "pill sm danger",
    "data-role": "clear-autosave",
    text: t("settings.files.clearAuto"),
    onclick: async () => {
      const ok = await confirmDialog({
        title: t("settings.files.clearAuto.title"),
        body: t("settings.files.clearAuto.body"),
        okLabel: t("settings.files.clearAuto.ok"),
        danger: true,
      });
      if (!ok) return;
      await currentFileIo()?.clearAutosaveStore();
      toast(t("settings.files.clearAuto.done"), "ok");
    },
  });

  const size = h("span", { class: "st-value", "data-role": "opfs-size" }, t("settings.files.measuring"));
  let measured: OpfsSize = { total: 0, stale: 0, staleNames: [], files: 0 };
  const clearTemp = h("button", {
    class: "pill sm danger",
    "data-role": "clear-opfs",
    text: t("settings.files.clearTemp"),
    disabled: "",
  }) as HTMLButtonElement;
  const measure = async () => {
    try {
      measured = await measureTakes();
    } catch {
      size.textContent = t("settings.files.noOpfs");
      return;
    }
    size.textContent = t("settings.files.size", { total: mb(measured.total), files: measured.files, stale: mb(measured.stale) });
    clearTemp.disabled = measured.staleNames.length === 0 || recordPhase.value !== "idle";
  };
  void measure();
  d.add(effect(() => void (recordPhase.value, void measure()))); // a finished take adds a file
  clearTemp.addEventListener("click", async () => {
    await measure();
    if (!measured.staleNames.length) return;
    const ok = await confirmDialog({
      title: t("settings.files.clearTemp.title"),
      body: t("settings.files.clearTemp.body", { n: measured.staleNames.length, size: mb(measured.stale) }),
      okLabel: t("settings.files.clearTemp.ok"),
      danger: true,
    });
    if (!ok) return;
    const dir = await takesDir();
    let freed = 0;
    for (const name of measured.staleNames) {
      try {
        await dir?.removeEntry(name);
        freed++;
      } catch (err) {
        console.warn("could not remove", name, err);
      }
    }
    toast(t("settings.files.clearTemp.done", { n: freed, size: mb(measured.stale) }), "ok");
    await measure();
  });
  void app;

  return wrap(
    "files",
    row(t("settings.files.autosave"), toggle(d, settings.autosaveOn, "autosave-on"), t("settings.files.autosave.note")),
    row(t("settings.files.interval"), interval, t("settings.files.interval.note")),
    row(t("settings.files.copies"), clear, t("settings.files.copies.note")),
    row(t("settings.files.temp"), size, t("settings.files.temp.note")),
    row("", clearTemp, t("settings.files.clearTemp.note")),
  );
}

// ------------------------------------------------------------------ 8. 匯出
function exportSection(d: Disposer, app: App): HTMLElement {
  return wrap(
    "export",
    row(
      t("settings.export.depth"),
      seg(
        d,
        settings.exportBitDepth,
        [
          [16, "16-bit"],
          [24, "24-bit"],
          [32, "32 float"],
        ],
        "export-depth",
      ),
      t("settings.export.depth.note"),
    ),
    row(
      t("settings.export.rate"),
      seg(
        d,
        settings.exportSampleRate,
        [
          [0, t("settings.export.rate.follow", { khz: app.ctx.sampleRate / 1000 })],
          [44100, "44.1 kHz"],
          [48000, "48 kHz"],
          [96000, "96 kHz"],
        ],
        "export-rate",
      ),
      t("settings.export.rate.note"),
    ),
    row(
      t("settings.export.tail"),
      numberField(d, settings.exportTailSeconds, { min: 0, max: 30, step: 0.5, unit: t("settings.export.tail.unit"), name: "export-tail" }),
      t("settings.export.tail.note"),
    ),
  );
}

// ------------------------------------------------------------------ 9. 外掛
// ------------------------------------------------------------------ 9. 節拍分析
function analysisSection(d: Disposer): HTMLElement {
  const input = h("input", {
    class: "dv-text",
    placeholder: t("settings.analysis.model.placeholder"),
    spellcheck: "false",
    "aria-label": t("settings.analysis.model.aria"),
    "data-setting": "analysis-model",
  }) as HTMLInputElement;
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") input.blur();
  });
  input.addEventListener("change", () => {
    const v = input.value.trim();
    settings.analysisModelUrl.value = v || DEFAULT_MODEL_URL;
    input.value = settings.analysisModelUrl.value;
  });
  d.add(effect(() => void (document.activeElement !== input && (input.value = settings.analysisModelUrl.value))));
  const reset = h("button", {
    class: "pill sm",
    "data-role": "analysis-model-default",
    text: t("settings.analysis.model.default"),
    onclick: () => (settings.analysisModelUrl.value = DEFAULT_MODEL_URL),
  }) as HTMLButtonElement;
  d.add(effect(() => void (reset.disabled = settings.analysisModelUrl.value === DEFAULT_MODEL_URL)));
  const offered = catalog("beats").filter((info) => info.commercialUse && !info.copyleft);
  const plain = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "CC0-1.0", "Unlicense"]);
  const choice = select(
    d,
    settings.analysisModel,
    offered.map((info) => ({
      value: info.id,
      label: `${info.name} · ${Math.round(info.downloadBytes / 1e6)} MB${plain.has(info.license) ? "" : ` · ${info.license}`}`,
    })),
    "analysis-analyzer",
    (raw) => raw,
  );
  return wrap(
    "analysis",
    row(t("settings.analysis.analyzer"), choice, t("settings.analysis.analyzer.note")),
    row(t("settings.analysis.model"), h("span", { class: "st-numwrap" }, input, reset), t("settings.analysis.model.note")),
    row("", null, t("settings.analysis.model.big")),
    row(
      t("settings.analysis.onsets"),
      slider(d, settings.onsetThreshold, { min: 0.05, max: 0.9, step: 0.05, name: "onset-threshold", format: (v) => v.toFixed(2) }),
      t("settings.analysis.onsets.note"),
    ),
    row("", null, t("settings.analysis.chords.note")),
  );
}

function plugins(d: Disposer, app: App): HTMLElement {
  const loaded = h("div", { class: "st-list", "data-role": "plugin-loaded" });
  d.add(
    effect(() => {
      void app.project.cells.revision.value;
      const rows: HTMLElement[] = [];
      for (const t of app.project.tracks)
        for (const dev of t.devices)
          rows.push(
            h(
              "div",
              { class: "st-item", "data-device": dev.id },
              h("span", { class: "st-iname" }, h("b", {}, dev.name), h("small", {}, `${t.name}${dev.vendor ? ` · ${dev.vendor}` : ""}`)),
              h("span", { class: "st-ival", title: dev.bundleUrl }, dev.bundleUrl),
            ),
          );
      loaded.replaceChildren(...(rows.length ? rows : [h("div", { class: "st-empty" }, t("settings.plugins.noneLoaded"))]));
    }),
  );

  const trusted = h("div", { class: "st-list", "data-role": "plugin-trusted" });
  d.add(
    effect(() => {
      trusted.replaceChildren(
        ...trustedBundleUrls.value.map((url) =>
          h(
            "div",
            { class: "st-item", "data-bundle": url },
            h("span", { class: "st-ival wide", title: url }, url),
            isBuiltinBundle(url)
              ? h("span", { class: "st-tag" }, t("settings.plugins.builtin"))
              : h(
                  "button",
                  {
                    class: "icon-btn sm",
                    "aria-label": t("settings.plugins.remove"),
                    "data-role": "bundle-remove",
                    onclick: () => untrustBundle(url),
                  },
                  "×",
                ),
          ),
        ),
      );
    }),
  );

  const url = h("input", {
    class: "dv-text",
    placeholder: "/plugins/example.wclap",
    spellcheck: "false",
    "aria-label": "Bundle URL",
    "data-role": "bundle-url",
  }) as HTMLInputElement;
  const clap = h("input", {
    class: "dv-text",
    placeholder: t("settings.plugins.clapId"),
    spellcheck: "false",
    "aria-label": "CLAP ID",
  }) as HTMLInputElement;
  for (const i of [url, clap]) i.addEventListener("keydown", (e) => e.stopPropagation());
  const msg = h("div", { class: "st-note", role: "status", "data-role": "bundle-status" });
  const add = h("button", { class: "pill sm primary", "data-role": "bundle-add", text: t("settings.plugins.verify") }) as HTMLButtonElement;
  add.addEventListener("click", async () => {
    const value = url.value.trim();
    if (!value) {
      msg.textContent = t("settings.plugins.needUrl");
      msg.classList.add("st-warn");
      return;
    }
    add.disabled = true;
    msg.classList.remove("st-warn");
    msg.textContent = t("settings.plugins.checking");
    try {
      await validateBundle(app, value, clap.value.trim() || undefined); // the same check the device panel runs
      trustBundle(value);
      msg.textContent = t("settings.plugins.approved");
      url.value = "";
    } catch (err) {
      msg.classList.add("st-warn");
      msg.textContent = t("settings.plugins.failed", { error: err instanceof Error ? err.message : String(err) });
    } finally {
      add.disabled = false;
    }
  });

  return wrap(
    "plugins",
    h("div", { class: "st-sub2" }, t("settings.plugins.loadedTitle")),
    loaded,
    h("div", { class: "st-sub2" }, t("settings.plugins.trustedTitle")),
    trusted,
    h("div", { class: "st-form" }, url, clap, add, msg),
    h("div", { class: "st-note" }, t("settings.plugins.note")),
  );
}

// ------------------------------------------------------------------ 10. 快捷鍵
const GROUPS: Array<[string, () => string]> = [
  ["transport", () => t("settings.keys.transport")],
  ["record", () => t("settings.keys.record")],
  ["edit", () => t("settings.keys.edit")],
  ["view", () => t("settings.keys.view")],
  ["file", () => t("settings.keys.file")],
  ["export", () => t("settings.keys.export")],
  ["history", () => t("settings.keys.history")],
  ["settings", () => t("settings.keys.settings")],
  ["help", () => t("settings.keys.help")],
  ["other", () => t("settings.keys.other")],
];

/** Shortcuts that no command owns (they live in a view's own handler). */
const EXTRA: Array<[() => string, string, () => string]> = [
  [() => t("settings.keys.kbWhen"), "A W S E D F T G Y H U J K", () => t("settings.keys.kbPlay")],
  [() => t("settings.keys.kbWhen"), "Z / X", () => t("settings.keys.kbOctave")],
  [() => t("settings.keys.dragWhen"), "Alt", () => t("settings.keys.noSnap")],
  [() => t("settings.keys.escWhen"), "Esc", () => t("settings.keys.esc")],
];

function shortcuts(app: App): HTMLElement {
  const byId = new Map<string, string[]>();
  for (const [shortcut, id] of app.commands.shortcuts) byId.set(id, [...(byId.get(id) ?? []), shortcut]);
  const grouped = new Map<string, Array<{ label: string; keys: string }>>();
  for (const c of app.commands.list()) {
    const keys = byId.get(c.id);
    if (!keys) continue;
    const g = GROUPS.find(([k]) => k === c.id.split(".")[0])?.[0] ?? "other";
    grouped.set(g, [...(grouped.get(g) ?? []), { label: c.label, keys: keys.map(prettyShortcut).join(" / ") }]);
  }
  const order = GROUPS.map(([id]) => id);
  const blocks: HTMLElement[] = [];
  for (const g of order) {
    const items = grouped.get(g);
    if (!items?.length) continue;
    blocks.push(
      h(
        "div",
        { class: "st-kgroup", "data-group": g },
        h("div", { class: "st-sub2" }, GROUPS.find(([k]) => k === g)![1]()),
        h("div", { class: "help-grid" }, ...items.flatMap((i) => [h("span", {}, i.label), h("span", { class: "kbd" }, i.keys)])),
      ),
    );
  }
  blocks.push(
    h(
      "div",
      { class: "st-kgroup", "data-group": "contextual" },
      h("div", { class: "st-sub2" }, t("settings.keys.contextual")),
      h(
        "div",
        { class: "help-grid" },
        ...EXTRA.flatMap(([when, keys, what]) => [
          h("span", {}, t("settings.keys.when", { what: what(), when: when() })),
          h("span", { class: "kbd" }, keys),
        ]),
      ),
    ),
  );
  return wrap("shortcuts", h("div", { class: "st-note" }, t("settings.keys.note")), ...blocks);
}
