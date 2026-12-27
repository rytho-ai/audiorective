// The studio's own plug-ins: what plugins/catalog.json lists and plugins/fetch.mjs has put beside the app.
import { WebClapHost, type WebClapDescriptor } from "@audiorective/host/webclap";
import { cell, effect, untracked } from "@audiorective/core";
import type { ProjectTrack } from "@audiorective/daw";
import type { App } from "../../app";
import { t, type MsgId } from "../../i18n";
import { toast } from "../../io/toast";
import catalog from "../../../plugins/catalog.json";
import { openPluginWindow } from "./plugin-window";
import { webclapOptions } from "./webclap";

export type CataloguePlugin = Readonly<(typeof catalog.plugins)[number]>;
export type PluginGroup = "instrument" | "space" | "dynamics" | "tone" | "tools";
export const PLUGIN_GROUPS: readonly PluginGroup[] = ["instrument", "space", "dynamics", "tone", "tools"];

const FOLDER = "plugin-catalogue";
export const LICENCES_URL = `${FOLDER}/licences.html`;
const bundleOf = (plugin: CataloguePlugin) => catalog.bundles[plugin.bundle as keyof typeof catalog.bundles];
/** Relative, so a song finds the plug-in wherever the studio is served. */
export const bundleUrl = (plugin: CataloguePlugin): string => `${FOLDER}/${plugin.bundle}.wclap`;

const shots = import.meta.glob<string>("../../../plugins/shots/*.webp", { eager: true, query: "?url", import: "default" });
/** A picture of the plug-in's own window. */
export const shotUrl = (plugin: CataloguePlugin): string | undefined => shots[`../../../plugins/shots/${plugin.slug}.webp`];
/** Whether someone other than the plug-in's author published this build. */
export const isPort = (plugin: CataloguePlugin): boolean => !bundleOf(plugin).url.includes("/charCulbert/");
export const about = (plugin: CataloguePlugin): string => t(`plugins.about.${plugin.slug}` as MsgId);

/** The plug-ins this copy of the studio has files for, or why there are none; null until `loadCatalogue` has looked. */
export const offered = cell<{ plugins: readonly CataloguePlugin[]; problem?: MsgId } | null>(null);
let looking = false;
/** Called when the plug-ins are opened. After a failed request the next opening asks again. */
export async function loadCatalogue(): Promise<void> {
  const known = untracked(() => offered.value);
  if (looking || (known && known.problem !== "plugins.unreachable")) return;
  looking = true;
  try {
    const response = await fetch(`${FOLDER}/installed.json`);
    if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
    // a development server without the files answers with a page instead of a 404
    const installed: Record<string, string> = response.ok ? await response.json().catch(() => ({})) : {};
    const plugins = catalog.plugins.filter((plugin) => installed[plugin.bundle] === bundleOf(plugin).sha256);
    offered.value = plugins.length ? { plugins } : { plugins, problem: "plugins.missing" };
  } catch {
    offered.value = { plugins: [], problem: "plugins.unreachable" };
  } finally {
    looking = false;
  }
}

/** What is being added, with the whole percent of its download; null once the plug-in starts. */
export const adding = cell<{ slug: string; percent: number | null } | null>(null);

const STOPPED = "stopped";
const STALL_MS = 20_000;
let running: AbortController | null = null;
/** Stops the download that is under way. A plug-in that already starts is added. */
export const stopAdding = (): void => running?.abort(STOPPED);

/** Reads the module once, so the person sees a large download move and can stop it; the host then takes it from the browser's cache. */
async function download(plugin: CataloguePlugin, control: AbortController): Promise<void> {
  let stall = 0;
  const alive = () => {
    clearTimeout(stall);
    stall = window.setTimeout(() => control.abort(), STALL_MS);
  };
  alive();
  try {
    await read(plugin, control.signal, alive);
  } finally {
    clearTimeout(stall);
  }
}
async function read(plugin: CataloguePlugin, signal: AbortSignal, alive: () => void): Promise<void> {
  const response = await fetch(`${bundleUrl(plugin)}/module.wasm`, { signal });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const total = bundleOf(plugin).moduleBytes;
  let got = 0;
  let shown = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) return;
    alive();
    got += value.byteLength;
    const percent = Math.min(100, Math.floor((got / total) * 100));
    if (percent > shown) adding.value = { slug: plugin.slug, percent: (shown = percent) };
  }
}

async function identify(app: App, plugin: CataloguePlugin): Promise<WebClapDescriptor> {
  const probe = await WebClapHost.load(app.ctx, { url: bundleUrl(plugin), pluginId: plugin.clapId, workletUrl: webclapOptions.workletUrl });
  probe.dispose();
  return probe.descriptor;
}

const kinds = new Map(catalog.plugins.map((plugin) => [plugin.clapId, plugin.kind]));
/** Whether a plug-in makes its MIDI track's sound. One that is not loaded and not in the catalogue does when it is first, where the engine sends the notes. */
const isInstrument = (app: App, track: ProjectTrack, device: ProjectTrack["devices"][number]): boolean => {
  const features = app.ws.host(device.id)?.descriptor.features;
  if (features) return features.includes("instrument");
  const kind = kinds.get(device.pluginId);
  return kind ? kind === "instrument" : track.devices[0] === device;
};

/**
 * Where a plug-in goes: onto the track, onto a new one, or nowhere, with the text that says why.
 * An instrument takes the place of a MIDI track's sound. An effect needs a sound that a plug-in makes: as soon as a MIDI track has any
 * plug-in, the engine plays its notes into the first one and leaves the built-in instrument out, so an effect alone would make it silent.
 */
export function placeFor(app: App, plugin: CataloguePlugin, track: ProjectTrack | null | undefined): "track" | "new" | { refused: MsgId } {
  if (plugin.kind === "instrument") return track?.kind === "midi" ? "track" : "new";
  if (!track) return { refused: "browser.needTrack" };
  if (track.kind === "midi" && !track.devices.some((device) => isInstrument(app, track, device))) return { refused: "plugins.needInstrument" };
  return "track";
}

/**
 * Puts a plug-in where `placeFor` says, opens its window and offers Undo; one Undo step. An effect goes to the end of the track's plug-ins.
 * An instrument takes the place of the track's instrument plug-in and leaves the effects.
 */
export async function addFromCatalogue(app: App, plugin: CataloguePlugin, trackId: string | undefined): Promise<void> {
  if (untracked(() => adding.value)) return;
  const { project } = app;
  const target = () => project.tracks.find((track) => track.id === trackId);
  const place = placeFor(app, plugin, target());
  adding.value = { slug: plugin.slug, percent: 0 };
  const control = (running = new AbortController());
  const leave = effect(() => void (app.project !== project && control.abort(STOPPED))); // another song was opened
  try {
    if (typeof place === "object") throw new Error(t(place.refused));
    try {
      await download(plugin, control);
    } catch {
      if (control.signal.reason === STOPPED) return;
      throw new Error(t("plugins.downloadFailed", { name: plugin.name }));
    }
    running = null;
    adding.value = { slug: plugin.slug, percent: null };
    const { id: pluginId, name, vendor, version } = await identify(app, plugin);
    if (app.project !== project) return;
    const into = place === "new" ? undefined : target();
    if (place === "track" && !into) throw new Error(t("plugins.trackGone"));
    const { deviceId, track } = project.edit(
      t("plugins.undo", { name: plugin.name }),
      () => {
        const track = into ?? project.addTrack(plugin.name, "midi");
        const before =
          plugin.kind === "instrument" ? track.devices.filter((device) => isInstrument(app, track, device)).map((device) => device.id) : [];
        const device = project.addDevice(track.id, { kind: "webclap", pluginId, name, vendor, version, bundleUrl: bundleUrl(plugin) });
        if (plugin.kind === "instrument") project.moveDevice(device.id, 0);
        for (const id of before) project.removeDevice(id);
        return { deviceId: device.id, track };
      },
      { author: app.author },
    );
    app.ui.selectedTrackId.value = track.id;
    await app.ws.flush();
    if (app.project !== project) return;
    if (app.ws.host(deviceId)?.hasEditor) openPluginWindow(deviceId);
    const done = into ? t("plugins.done", { name: plugin.name, track: track.name }) : t("plugins.doneNew", { name: plugin.name });
    toast(done, "ok", 6000, { label: t("browser.undo"), run: () => void project.undo() });
  } catch (error) {
    toast(t("devices.plugin.addFailed", { error: error instanceof Error ? error.message : String(error) }), "error", 6000);
  } finally {
    leave();
    running = null;
    adding.value = null;
  }
}
