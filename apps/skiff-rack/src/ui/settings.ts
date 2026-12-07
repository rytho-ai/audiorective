import type { Player } from "../play/player";
import type { PatchFiles } from "../patch/files";
import type { RackView } from "./rack";
import { SAMPLE_RATES } from "../engine/rack-engine";
import { changeSampleRate, fmtRate, type AudioMenuHost } from "./audio-menu";
import { canPickOutput, listOutputDevices, pickOutput, sinkSupported, type OutputDevices } from "./audio-devices";
import { cableStyle, setCableStyle } from "./cable-style";
import { esc } from "./html";
import { closePop } from "./menus";
import { currentSkin, onSkin, setSkin, SKINS, skinName, type SkinId } from "./skins";
import { setViewPrefs, viewPrefs } from "./view-prefs";
import { LANGS, lang, languageNames, saveLang, t, type Lang } from "../i18n";

/**
 * The settings dialog: what the person can choose, in one place, drawn from the same parts as the toolbar's popups (`.pop`, `.mi`, `.chip`, `.cap2`).
 * Every control here changes the same state as its twin elsewhere (the skin button, the Cables menu, the audio popup, the MIDI light), so the two never disagree.
 * Language is the one choice that reloads the page: the toolbar and the menus are built from template strings in the language of the page load.
 */
export interface SettingsHost {
  audio: AudioMenuHost;
  player: Player | null;
  files: PatchFiles;
  view: RackView;
}
type Section = "language" | "appearance" | "audio" | "midi";
const SECTIONS: Section[] = ["language", "appearance", "audio", "midi"];
const ICONS: Record<Section, string> = {
  language: "M2 3h8M6 1v2M3.5 3c.4 2.4 2 4.3 4 5M8.5 3c-.5 2.8-2.5 5-5.5 6M8.5 13l2.5-6 2.5 6M9.3 11h3.4",
  appearance: "M7 1.5a5.5 5.5 0 1 0 0 11c.8 0 1.2-.6 1.2-1.2 0-.8-.6-1-.6-1.8 0-.7.6-1.2 1.3-1.2H10.5a2.5 2.5 0 0 0 2.5-2.5C13 3.8 10.4 1.5 7 1.5z",
  audio: "M2 5.5v3h2.6L8 11.5v-9L4.6 5.5zM10 5a3 3 0 0 1 0 4",
  midi: "M2 2.5h10v9H2zM4.5 5v2.5M7 5v2.5M9.5 5v2.5",
};
const ICON = (d: string) =>
  `<svg viewBox="0 0 14 14" style="fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round"><path d="${d}"/></svg>`;

let openNow: (() => void) | null = null;

export function openSettings(host: SettingsHost, start: Section = "language") {
  if (openNow) return openNow();
  closePop();
  let section: Section = start;
  let devices: OutputDevices = { devices: [], hidden: false };
  let note = "";
  const opener = document.activeElement as HTMLElement | null;

  const scrim = document.createElement("div");
  scrim.className = "set-scrim";
  scrim.innerHTML = `
    <div class="pop set-card" id="settings" role="dialog" aria-modal="true" aria-labelledby="set-title">
      <div class="set-head"><span id="set-title" class="set-title">${esc(t("settings.title"))}</span><div class="tb ghost" id="set-close" role="button" tabindex="0" aria-label="${esc(t("settings.close"))}" title="${esc(t("settings.close"))}"><svg viewBox="0 0 14 14"><path d="M3 3l8 8M11 3l-8 8" style="fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round"/></svg></div></div>
      <div class="set-body"><nav class="set-nav" id="set-nav" aria-label="${esc(t("settings.sections"))}"></nav><div class="set-page" id="set-page" tabindex="-1"></div></div>
    </div>`;
  const card = scrim.querySelector<HTMLElement>("#settings")!;
  const nav = scrim.querySelector<HTMLElement>("#set-nav")!;
  const page = scrim.querySelector<HTMLElement>("#set-page")!;

  const radio = (label: string, on: boolean, attr: string, kbd = "") =>
    `<div class="mi${on ? " on" : ""}" ${attr} role="radio" aria-checked="${on}" tabindex="0"><span>${esc(label)}</span>${kbd ? `<span class="kbd">${esc(kbd)}</span>` : ""}</div>`;
  const toggle = (label: string, on: boolean, act: string) =>
    `<div class="mi" data-act="${act}" role="switch" aria-checked="${on}" tabindex="0"><span>${esc(label)}</span><span class="kbd">${esc(on ? t("value.on") : t("value.off"))}</span></div>`;
  const slider = (label: string, id: string, min: number, max: number, value: number) =>
    `<label class="set-slider"><span class="set-row"><span>${esc(label)}</span><span class="mute" id="${id}-v">${Math.round(value * 100)}%</span></span><input id="${id}" type="range" min="${min}" max="${max}" step="0.05" value="${value}" style="accent-color: var(--ui-acc);" /></label>`;
  const group = (title: string, body: string, hint = "") =>
    `<section class="set-group"><span class="cap2">${esc(title)}</span>${body}${hint ? `<p class="set-hint">${hint}</p>` : ""}</section>`;

  const pages: Record<Section, () => string> = {
    language: () =>
      group(
        t("settings.language"),
        `<div role="radiogroup" aria-label="${esc(t("settings.language"))}">${LANGS.map((l) => radio(languageNames[l], l === lang(), `data-lang="${l}"`)).join("")}</div>`,
        esc(t("settings.language.note")),
      ),
    appearance: () =>
      group(
        t("settings.skin"),
        `<div class="set-chips" role="radiogroup" aria-label="${esc(t("settings.skin"))}">${SKINS.map((s) => `<div class="chip${s.id === currentSkin() ? " on" : ""}" data-skin="${s.id}" role="radio" aria-checked="${s.id === currentSkin()}" tabindex="0">${esc(skinName(s.id))}</div>`).join("")}</div>`,
        esc(t("settings.skin.note")),
      ) +
      group(
        t("settings.cables"),
        slider(t("cables.opacity"), "set-opacity", 0.2, 1, cableStyle.opacity) +
          slider(t("cables.tension"), "set-tension", 0, 1, cableStyle.tension) +
          toggle(t("cables.level"), cableStyle.level, "level") +
          toggle(t("cables.tips"), viewPrefs.tooltips, "tips"),
      ),
    audio: () => {
      const { engine } = host.audio;
      const cur = engine.ctx.sampleRate;
      const rates = group(
        t("audio.rate"),
        `<div role="radiogroup" aria-label="${esc(t("audio.rate"))}">${SAMPLE_RATES.map((hz) => radio(fmtRate(hz), hz === cur, `data-rate="${hz}"`, hz === cur ? t("audio.rate.running") : engine.settings.sampleRate === hz ? t("audio.rate.chosen") : "")).join("")}</div>`,
        esc(t("audio.rate.note")),
      );
      // the output device only where the browser can route the AudioContext (Chrome); elsewhere the system's own setting is the only one
      const sink = sinkSupported(engine)
        ? group(
            t("audio.device"),
            `<div role="radiogroup" aria-label="${esc(t("audio.device"))}">${[{ id: "", label: t("audio.device.default") }, ...devices.devices].map((d) => radio(d.label, d.id === engine.settings.sinkId, `data-sink="${esc(d.id)}"`)).join("")}</div>` +
              (canPickOutput() ? `<div class="mi" data-act="pick" role="button" tabindex="0"><span>${esc(t("audio.device.pick"))}</span></div>` : ""),
            devices.hidden ? esc(t("audio.device.hidden")) : "",
          )
        : "";
      return rates + sink + (note || engine.sinkNote ? `<p class="set-note" role="status">${esc(note || engine.sinkNote || "")}</p>` : "");
    },
    midi: () => {
      const player = host.player;
      const names = player?.inputs ?? [];
      const status = names.length
        ? names
            .map(
              (n) =>
                `<div class="mi" style="cursor: default;"><span>${esc(n)}</span><span class="kbd">${esc(t("settings.midi.connected"))}</span></div>`,
            )
            .join("")
        : `<div class="mi mute" style="cursor: default;"><span>${esc(player?.error ? t("bar.midi.noAccess", { why: player.error }) : t("settings.midi.none"))}</span></div>`;
      return group(
        t("settings.midi.inputs"),
        status +
          `<div class="set-actions"><div class="tb" id="set-midi-connect" role="button" tabindex="0">${esc(t("settings.midi.connect"))}</div></div>`,
        esc(t("settings.midi.note")),
      );
    },
  };

  const paint = () => {
    nav.innerHTML = SECTIONS.map(
      (id) =>
        `<div class="mi${id === section ? " on" : ""}" data-section="${id}" role="tab" aria-selected="${id === section}" tabindex="0">${ICON(ICONS[id])}<span class="set-nav-label">${esc(t(`settings.${id}` as const))}</span></div>`,
    ).join("");
    page.innerHTML = pages[section]();
  };
  // a slider or a typed field must keep its focus while it moves, so only discrete choices repaint the page
  const repaintPage = () => (page.innerHTML = pages[section]());

  const go = (id: Section) => {
    section = id;
    note = "";
    paint();
    if (id === "audio") void listOutputDevices().then((d) => ((devices = d), section === "audio" && repaintPage()));
  };

  const activate = async (el: HTMLElement) => {
    const ds = el.dataset;
    if (ds.section) return go(ds.section as Section);
    if (ds.lang) {
      const next = ds.lang as Lang;
      if (next === lang()) return;
      saveLang(next);
      host.files.autosaveNow(); // the patch survives the reload; the sound restarts with the next click
      return location.reload();
    }
    if (ds.skin) {
      setSkin(ds.skin as SkinId);
      return repaintPage();
    }
    if (ds.act === "level") (setCableStyle({ level: !cableStyle.level }), repaintPage());
    else if (ds.act === "tips") (setViewPrefs({ tooltips: !viewPrefs.tooltips }), repaintPage());
    else if (ds.rate) {
      const hz = Number(ds.rate);
      if (hz === host.audio.engine.ctx.sampleRate) return;
      // the status line lies under this dialog, so what the change says is shown in the page
      await changeSampleRate({ ...host.audio, say: (m) => ((note = m), repaintPage()) }, hz);
      repaintPage();
    } else if (ds.sink !== undefined) {
      note = (await host.audio.engine.setSink(ds.sink)) ?? "";
      repaintPage();
    } else if (ds.act === "pick") {
      note = await pickOutput(host.audio.engine);
      devices = await listOutputDevices();
      repaintPage();
    } else if (el.id === "set-midi-connect" && host.player) {
      await host.player.open();
      repaintPage();
    }
  };

  const close = () => {
    openNow = null;
    offSkin();
    offMidi?.();
    document.removeEventListener("keydown", onKey, true);
    scrim.remove();
    if (opener?.isConnected) opener.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      return close();
    }
    if (e.key === "Tab") {
      // keep Tab inside the dialog
      const items = [...card.querySelectorAll<HTMLElement>("[tabindex='0'], input")];
      const first = items[0],
        last = items[items.length - 1];
      if (first && last && e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
      else if (first && last && !e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
    }
    if ((e.key === " " || e.key === "Enter") && (e.target as HTMLElement).matches?.("[tabindex='0']")) {
      e.preventDefault();
      void activate(e.target as HTMLElement);
    }
    // the rack's own keys (computer keyboard notes, Delete, Ctrl Z ...) are not for a dialog: nothing past this point hears them
    e.stopPropagation();
  };

  scrim.addEventListener("pointerdown", (e) => e.target === scrim && close());
  card.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-section],[data-lang],[data-skin],[data-act],[data-rate],[data-sink],#set-midi-connect",
    );
    if (el) void activate(el);
    else if ((e.target as HTMLElement).closest("#set-close")) close();
  });
  card.addEventListener("input", (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id === "set-opacity") setCableStyle({ opacity: +el.value });
    else if (el.id === "set-tension") setCableStyle({ tension: +el.value });
    else return;
    const out = card.querySelector(`#${el.id}-v`);
    if (out) out.textContent = `${Math.round(+el.value * 100)}%`;
  });
  card
    .querySelector<HTMLElement>("#set-close")!
    .addEventListener("keydown", (e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), close()));

  // what changes elsewhere while this is open (the skin button is not reachable under the scrim, but the MCP page and a MIDI device are)
  const offSkin = onSkin(() => section === "appearance" && repaintPage());
  const offMidi = host.player?.onChange(() => section === "midi" && repaintPage());

  document.addEventListener("keydown", onKey, true);
  document.body.append(scrim);
  openNow = close;
  go(section);
  card.querySelector<HTMLElement>(".mi.on")?.focus();
}
