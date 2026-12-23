// Settings pages Decks, Sync, Mixer, Audio and Library (P1e) and the behaviour that is not already in core: auto gain, the main output
// device and the readouts. Most settings are read where they act (deckctl.ts, app.ts, console/deck.ts); each row here just writes its
// persisted cell (core/settings.ts). `install` wires auto gain and the output device once, at start.
import type { AnalyzerInfo } from "@audiorective/analysis";
import { cell } from "@audiorective/core";
import type { App } from "../../core/app";
import type { Feature } from "../../core/features";
import { t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { offered } from "../../core/settings";
import { loadDemoTracks, type TrackEntry } from "../../state/tracks";
import { h } from "../../ui/dom";
import { MODEL_CARD } from "../../engine/models";
import { buttonRow, group, infoRow, linkRow, segRow, toggleRow } from "../../ui/rows";

import { clearLibraryAndRestoreDemo } from "../library/api";
import { installAutoGain } from "./autogain";
import { installOutputDevice, listOutputs, outputState } from "./output";
import { strings } from "@audiorective/i18n/dj-booth/settings-pages";

const note = (...children: (string | Node)[]) => h("p", { class: "row-desc set-note", style: "padding: 0 18px 14px; margin: 0;" }, ...children);

/** a device picker in a row: reuses the button row's layout and swaps its button for a select */
function selectRow(o: { id: string; label: string; desc: string; isNew?: boolean }, select: HTMLSelectElement) {
  const row = buttonRow({ ...o, button: "", onClick: () => {} });
  select.className = "btn row-button";
  select.setAttribute("aria-label", o.label);
  row.querySelector(".row-button")!.replaceWith(select);
  return row;
}

async function fillDevices(select: HTMLSelectElement, first: string, current: string, labelN: (n: number) => string): Promise<string | null> {
  try {
    const list = await listOutputs();
    select.replaceChildren(
      h("option", { value: "" }, first),
      ...list.filter((d) => d.id && d.id !== "default").map((d, i) => h("option", { value: d.id }, /^#\d+$/.test(d.label) ? labelN(i + 1) : d.label)),
    );
    select.value = Array.from(select.options).some((o) => o.value === current) ? current : "";
    return null;
  } catch (e) {
    return String((e as Error).message ?? e);
  }
}

/** licences that need no mention beside a model's name */
const PLAIN_LICENSES = new Set(["MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC", "CC0-1.0", "Unlicense"]);

/** an option of a catalog choice: the name, the download size ("no download" for pure code) and the licence when it is not plainly commercial */
function modelOption(info: AnalyzerInfo): { value: string; label: string } {
  const size = info.downloadBytes > 0 ? formatBytes(info.downloadBytes) : t("settings.library.model.noDownload");
  const licence = PLAIN_LICENSES.has(info.license) ? "" : ` · ${info.license}`;
  return { value: info.id, label: `${info.name} · ${size}${licence}` };
}

/** "142 MB / 2.1 GB" */
export function formatBytes(n: number): string {
  if (n < 1e6) return `${Math.max(0, Math.round(n / 1e3))} kB`;
  if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
  return `${(n / 1e9).toFixed(1)} GB`;
}

/**
 * Restore the demo tracks. HOOK for P1c: when the library feature stores tracks it sets `app.restoreDemoTracks` (returns how many
 * rows it added, and also puts them back in its store); until then the rows are added to the in-memory list.
 */
export type RestoreDemoTracks = () => Promise<number>;
async function restoreDemo(app: App): Promise<number> {
  const hook = (app as unknown as { restoreDemoTracks?: RestoreDemoTracks }).restoreDemoTracks;
  if (hook) return hook();
  const have = new Set(app.library.value.map((e) => e.id));
  const missing: TrackEntry[] = (await loadDemoTracks()).filter((e) => e.crates.includes("demo") && !have.has(e.id));
  if (missing.length) app.library.value = [...app.library.value, ...missing];
  return missing.length;
}

export const feature: Feature = {
  strings,
  install(app) {
    const stops = [installAutoGain(app), installOutputDevice(app)];
    return () => stops.forEach((s) => s());
  },
  settings: [
    {
      id: "decks.timing",
      tab: "decks",
      order: 10,
      mount(el, app) {
        const scope = new Scope();
        const s = app.settings;
        group(
          el,
          t("settings.decks.timing.title"),
          segRow(scope, {
            id: "tempoRange",
            label: t("settings.decks.pitch.label"),
            desc: t("settings.decks.pitch.desc"),
            options: [
              { value: 0.08, label: "±8%" },
              { value: 0.16, label: "±16%" },
            ],
            cell: s.tempoRange,
          }),
          segRow(scope, {
            id: "quantizeBeats",
            label: t("settings.decks.quant.label"),
            desc: t("settings.decks.quant.desc"),
            isNew: true,
            options: [
              { value: 0.25, label: "1/4" },
              { value: 0.5, label: "1/2" },
              { value: 1, label: "1" },
              { value: 2, label: "2" },
              { value: 4, label: "4" },
            ],
            cell: s.quantizeBeats,
          }),
          toggleRow(scope, {
            id: "keylockOnLoad",
            label: t("settings.decks.keylock.label"),
            desc: t("settings.decks.keylock.desc"),
            isNew: true,
            cell: s.keylockOnLoad,
          }),
        );
        return () => scope.dispose();
      },
    },
    {
      id: "decks.loading",
      tab: "decks",
      order: 20,
      mount(el, app) {
        const scope = new Scope();
        const s = app.settings;
        group(
          el,
          t("settings.decks.loading.title"),
          segRow(scope, {
            id: "onLoad",
            label: t("settings.decks.onload.label"),
            desc: t("settings.decks.onload.desc"),
            isNew: true,
            options: [
              { value: "start", label: t("settings.decks.onload.start") },
              { value: "cue", label: t("settings.decks.onload.cue") },
            ],
            cell: s.onLoad,
          }),
          segRow(scope, {
            id: "endWarning",
            label: t("settings.decks.endwarn.label"),
            desc: t("settings.decks.endwarn.desc"),
            isNew: true,
            options: [
              { value: "off", label: t("settings.decks.endwarn.off") },
              { value: "30", label: "30 s" },
              { value: "60", label: "60 s" },
            ],
            cell: s.endWarning,
          }),
          infoRow({
            id: "onAir",
            label: t("settings.decks.onair.label"),
            desc: t("settings.decks.onair.desc"),
            isNew: true,
            value: t("settings.decks.onair.value"),
          }),
        );
        return () => scope.dispose();
      },
    },
    {
      id: "sync.main",
      tab: "sync",
      order: 10,
      mount(el, app) {
        const scope = new Scope();
        const s = app.settings;
        group(
          el,
          t("settings.sync.title"),
          segRow(scope, {
            id: "syncMode",
            label: t("settings.sync.mode.label"),
            desc: t("settings.sync.mode.desc"),
            isNew: true,
            options: [
              { value: "tempo", label: t("settings.sync.mode.tempo") },
              { value: "phase", label: t("settings.sync.mode.phase") },
            ],
            cell: s.syncMode,
          }),
          toggleRow(scope, {
            id: "snapToGrid",
            label: t("settings.sync.snap.label"),
            desc: t("settings.sync.snap.desc"),
            isNew: true,
            cell: s.snapToGrid,
          }),
          toggleRow(scope, {
            id: "keepSyncOnLoad",
            label: t("settings.sync.keep.label"),
            desc: t("settings.sync.keep.desc"),
            isNew: true,
            cell: s.keepSyncOnLoad,
          }),
        );
        return () => scope.dispose();
      },
    },
    {
      id: "mixer.main",
      tab: "mixer",
      order: 10,
      mount(el, app) {
        const scope = new Scope();
        const s = app.settings;
        group(
          el,
          t("settings.mixer.title"),
          segRow(scope, {
            id: "xfCurve",
            label: t("settings.mixer.curve.label"),
            desc: t("settings.mixer.curve.desc"),
            options: [
              { value: "linear", label: "Linear" },
              { value: "power", label: "Power" },
              { value: "cut", label: "Cut" },
            ],
            cell: s.xfCurve,
          }),
          toggleRow(scope, {
            id: "autoGain",
            label: t("settings.mixer.autogain.label"),
            desc: t("settings.mixer.autogain.desc"),
            isNew: true,
            cell: s.autoGain,
          }),
        );
        el.append(note(t("settings.mixer.autogain.reach")));
        return () => scope.dispose();
      },
    },
    {
      id: "audio.main",
      tab: "audio",
      order: 10,
      mount(el, app) {
        const scope = new Scope();
        const s = app.settings;
        const mainSel = h("select", { "data-role": "main-device" });
        const phonesSel = h("select", { "data-role": "phones-device" });
        const status = note();
        const phonesStatus = note();
        const latency = infoRow({
          id: "latency",
          label: t("settings.audio.latency.label"),
          desc: t("settings.audio.latency.desc"),
          isNew: true,
          value: "…",
        });

        const labelN = (n: number) => t("settings.audio.main.n", { n });
        const fill = async () => {
          const bad = await fillDevices(mainSel, t("settings.audio.main.default"), s.outputDeviceId.value, labelN);
          await fillDevices(phonesSel, t("settings.audio.phones2.none"), s.phonesDeviceId.value, labelN);
          if (bad) status.textContent = t("settings.audio.main.noList", { reason: bad });
        };
        void fill();
        const onChange = () => void fill();
        navigator.mediaDevices?.addEventListener?.("devicechange", onChange);
        scope.add(() => navigator.mediaDevices?.removeEventListener?.("devicechange", onChange));
        mainSel.addEventListener("change", () => (s.outputDeviceId.value = mainSel.value));
        phonesSel.addEventListener("change", () => (s.phonesDeviceId.value = phonesSel.value));
        // the stored id may be reset by the output code when the device is gone
        scope.sub(s.outputDeviceId, (v) => {
          if (Array.from(mainSel.options).some((o) => o.value === v)) mainSel.value = v;
        });

        scope.sub(outputState, (o) => {
          status.textContent = t(o.statusKey, o.statusParams);
          mainSel.disabled = !o.supported;
        });
        const canSink = "setSinkId" in HTMLMediaElement.prototype;
        scope.sub(s.phonesMode, (m) => {
          phonesSel.disabled = m !== "device" || !canSink;
          phonesStatus.textContent = !canSink ? t("settings.audio.phones2.noSink") : t(app.engine.phones.statusKey, app.engine.phones.statusParams);
        });
        const refresh = () => {
          const ctx = app.ctx;
          const out = ctx.outputLatency;
          const base = ctx.baseLatency ?? 0;
          latency.update?.(
            typeof out === "number" && out > 0
              ? `${Math.round((out + base) * 1000)} ms`
              : t("settings.audio.latency.unknown", { base: Math.round(base * 1000) }),
          );
          phonesStatus.textContent = !canSink ? t("settings.audio.phones2.noSink") : t(app.engine.phones.statusKey, app.engine.phones.statusParams);
        };
        refresh();
        const timer = window.setInterval(refresh, 1000);
        scope.add(() => clearInterval(timer));

        group(
          el,
          t("settings.audio.title"),
          selectRow({ id: "outputDeviceId", label: t("settings.audio.main.label"), desc: t("settings.audio.main.desc"), isNew: true }, mainSel),
          segRow(scope, {
            id: "phonesMode",
            label: t("settings.audio.phones.label"),
            desc: t("settings.audio.phones.desc"),
            isNew: true,
            options: [
              { value: "off", label: t("settings.audio.phones.off") },
              { value: "split", label: t("settings.audio.phones.split") },
              { value: "device", label: t("settings.audio.phones.device") },
            ],
            cell: s.phonesMode,
          }),
          selectRow(
            { id: "phonesDeviceId", label: t("settings.audio.phones2.label"), desc: t("settings.audio.phones2.desc"), isNew: true },
            phonesSel,
          ),
          latency,
        );
        el.append(status, phonesStatus);
        return () => scope.dispose();
      },
    },
    {
      id: "library.analysis",
      tab: "library",
      order: 10,
      mount(el, app) {
        const scope = new Scope();
        const s = app.settings;
        // where the models come from: the committed copies ship with the app, the others download from Hugging Face on first use
        const modelsRow = linkRow({
          id: "modelFiles",
          label: t("settings.library.models.label"),
          desc: t("settings.library.models.desc"),
          link: t("settings.library.models.card"),
          href: MODEL_CARD,
        });
        group(
          el,
          t("settings.library.analysis.title"),
          segRow(scope, {
            id: "analysisModel",
            label: t("settings.library.model.label"),
            desc: t("settings.library.model.desc"),
            isNew: true,
            options: offered("beats").map(modelOption),
            cell: s.analysisModel,
          }),
          segRow(scope, {
            id: "keyModel",
            label: t("settings.library.keyModel.label"),
            desc: t("settings.library.keyModel.desc"),
            isNew: true,
            options: offered("key").map(modelOption),
            cell: s.keyModel,
          }),
          modelsRow,
          segRow(scope, {
            id: "beatCleanup",
            label: t("settings.library.cleanup.label"),
            desc: t("settings.library.cleanup.desc"),
            isNew: true,
            options: [
              { value: "dbn", label: t("settings.library.cleanup.dbn") },
              { value: "peaks", label: t("settings.library.cleanup.peaks") },
            ],
            cell: s.beatCleanup,
          }),
          toggleRow(scope, {
            id: "tagAnalysis",
            label: t("settings.library.tags.label"),
            desc: t("settings.library.tags.desc"),
            isNew: true,
            cell: s.tagAnalysis,
          }),
          toggleRow(scope, {
            id: "chordAnalysis",
            label: t("settings.library.chords.label"),
            desc: t("settings.library.chords.desc"),
            isNew: true,
            cell: s.chordAnalysis,
          }),
          toggleRow(scope, {
            id: "analyzeOnImport",
            label: t("settings.library.analyze.label"),
            desc: t("settings.library.analyze.desc"),
            isNew: true,
            cell: s.analyzeOnImport,
          }),
        );
        return () => scope.dispose();
      },
    },
    {
      id: "library.storage",
      tab: "library",
      order: 20,
      mount(el, app) {
        const scope = new Scope();
        const msg = note();
        const stored = infoRow({
          id: "storage",
          label: t("settings.library.stored.label"),
          desc: t("settings.library.stored.desc"),
          isNew: true,
          value: "…",
        });
        const refresh = async () => {
          try {
            const e = await navigator.storage.estimate();
            stored.update?.(e.usage === undefined ? t("settings.library.stored.unknown") : `${formatBytes(e.usage)} / ${formatBytes(e.quota ?? 0)}`);
          } catch {
            stored.update?.(t("settings.library.stored.unknown"));
          }
        };
        void refresh();
        const timer = window.setInterval(() => void refresh(), 3000);
        scope.add(() => clearInterval(timer));
        const busy = cell(false);
        group(
          el,
          t("settings.library.storage.title"),
          stored,
          buttonRow({
            id: "restoreDemo",
            label: t("settings.library.demo.label"),
            desc: t("settings.library.demo.desc"),
            isNew: true,
            button: t("settings.library.demo.button"),
            onClick: () => {
              if (busy.value) return;
              busy.value = true;
              restoreDemo(app)
                .then((n) => (msg.textContent = n ? t("settings.library.demo.done", { n }) : t("settings.library.demo.none")))
                .catch((e: Error) => (msg.textContent = t("settings.library.demo.failed", { reason: e.message })))
                .finally(() => {
                  busy.value = false;
                  void refresh();
                });
            },
          }),
          (() => {
            // two steps: the first click says what goes, the second does it (the checklist starts every round from here)
            let armed = false;
            const row = buttonRow({
              id: "clearLibrary",
              label: t("settings.library.clear.label"),
              desc: t("settings.library.clear.desc"),
              button: t("settings.library.clear.button"),
              onClick: () => {
                const btn = row.querySelector("button");
                if (!armed) {
                  armed = true;
                  if (btn) btn.textContent = t("settings.library.clear.confirm");
                  msg.textContent = t("settings.library.clear.warning");
                  return;
                }
                armed = false;
                if (btn) btn.textContent = t("settings.library.clear.button");
                clearLibraryAndRestoreDemo()
                  .then((ok) => (msg.textContent = t(ok ? "settings.library.clear.done" : "settings.library.clear.refused")))
                  .catch((e: Error) => (msg.textContent = t("settings.library.demo.failed", { reason: e.message })))
                  .finally(() => void refresh());
              },
            });
            return row;
          })(),
        );
        el.append(msg);
        return () => scope.dispose();
      },
    },
  ],
};
