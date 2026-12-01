// The Pads model: a drum track's saved sampler seen as pads. One pad = one sampler zone with its own key, sample and choke
// group, so everything here is an edit of the project (one Undo step) and travels with the .dawproject. A hit sounds the
// track's note through the live path the keyboard and the piano roll use (views/editors/audition.ts); the pattern is notes in
// a MIDI clip on the same track (the step grid over the clip), played by the transport like any other clip.
import { cell, type Cell } from "@audiorective/core";
import type { ProjectTrack, SamplerZoneInput } from "@audiorective/daw/project";
import type { App } from "../../app";
import { hat, kick, snare } from "../../demo/sounds";
import { t } from "../../i18n";
import { midiService } from "../../midi/service";
import { settings } from "../../settings";
import { sampleLibrary } from "../audition/library";
import { liveKeyboardOpen } from "../session/keyboard";
import { auditionNote } from "./audition";

/** Computer keys of the pads, in key order (left to right). */
export const PAD_KEYS = ["a", "s", "d", "f", "g", "h", "j", "k"] as const;
/** Choke groups the menu offers; a zone may carry any other valid id (a file, an agent) and it is listed too. */
export const CHOKE_GROUPS = ["hat", "a", "b", "c"] as const;

/** The four pads of a new kit: GM kick, snare, closed and open hat (the two hats share the "hat" group). */
const KIT = [
  { note: 36, id: "kick", name: "pads.kick" },
  { note: 38, id: "snare", name: "pads.snare" },
  { note: 42, id: "closed", name: "pads.closed", chokeGroup: "hat" },
  { note: 46, id: "open", name: "pads.open", chokeGroup: "hat" },
] as const;

/** The track the Pads tab edits: follows the selected MIDI track, or whatever the track menu last chose. */
const chosen = new WeakMap<App, Cell<string | null>>();

export function padTrackId(app: App): Cell<string | null> {
  let c = chosen.get(app);
  if (!c) {
    const first = () => {
      const midi = app.project.tracks.filter((tr) => tr.kind === "midi");
      const sel = midi.find((tr) => tr.id === app.ui.selectedTrackId.value);
      return (sel ?? midi.find((tr) => tr.sampler?.zones.length) ?? midi[0])?.id ?? null;
    };
    chosen.set(app, (c = cell<string | null>(first())));
  }
  return c;
}

/** The pad track now, or null when the project has no MIDI track (or the chosen one was removed: it falls back). */
export function padTrack(app: App): ProjectTrack | null {
  const c = padTrackId(app);
  const have = app.project.tracks.find((tr) => tr.id === c.value && tr.kind === "midi");
  if (have) return have;
  const fallback = app.project.tracks.find((tr) => tr.kind === "midi");
  return fallback ?? null;
}

/** A track's pads: its saved zones by key, lowest first (a zone of a key range is one pad at its lowest key). */
export function padZones(track: ProjectTrack | null) {
  return [...(track?.sampler?.zones ?? [])].sort((a, b) => a.lowNote - b.lowNote);
}

/** Every zone as an input without its audio: setTrackSampler keeps each zone's sample by id. */
function zoneInputs(track: ProjectTrack, patch: (z: SamplerZoneInput & { id: string }) => SamplerZoneInput): SamplerZoneInput[] {
  return (track.sampler?.zones ?? []).map((z) =>
    patch({
      id: z.id,
      name: z.name,
      rootNote: z.rootNote,
      lowNote: z.lowNote,
      highNote: z.highNote,
      release: z.release,
      volume: z.volume,
      ...(z.chokeGroup ? { chokeGroup: z.chokeGroup } : {}),
    } as SamplerZoneInput & { id: string }),
  );
}

const trackOf = (app: App, trackId: string) => app.project.tracks.find((tr) => tr.id === trackId && tr.kind === "midi");

function buffer(sr: number, pcm: Float32Array) {
  return { sampleRate: sr, channels: [pcm] };
}

/** Gives a track without pads the four-pad kit (built-in sounds): one Undo step. */
export function createKit(app: App, trackId: string): void {
  const sr = app.ctx.sampleRate;
  const sounds = { kick: kick(sr), snare: snare(sr), closed: hat(sr, false), open: hat(sr, true) };
  app.project.edit(
    t("pads.undo.kit"),
    () =>
      app.project.setTrackSampler(trackId, {
        zones: KIT.map((k) => ({
          id: k.id,
          name: t(k.name),
          audio: buffer(sr, sounds[k.id]),
          lowNote: k.note,
          highNote: k.note,
          release: 0.05,
          ...("chokeGroup" in k ? { chokeGroup: k.chokeGroup } : {}),
        })),
      }),
    { author: app.author },
  );
}

/** Puts a ready library sample on a pad (its audio only; key, name and group stay): one Undo step. Throws when the sample is not ready. */
export function assignSample(app: App, trackId: string, zoneId: string, sampleId: string): void {
  const track = trackOf(app, trackId);
  const lib = sampleLibrary(app);
  const row = lib.state.value.rows.find(({ id }) => id === sampleId);
  if (!track || !row || row.status !== "ready") throw new Error(t("pads.noSamples"));
  const lease = lib.acquire(sampleId);
  try {
    const { buffer: b } = lease;
    const audio = { sampleRate: b.sampleRate, channels: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice()) };
    app.project.edit(
      t("pads.undo.assign", { sample: row.name, pad: track.sampler?.zones.find((z) => z.id === zoneId)?.name ?? zoneId }),
      () => app.project.setTrackSampler(trackId, { zones: zoneInputs(track, (z) => (z.id === zoneId ? { ...z, audio } : z)) }),
      { author: app.author },
    );
  } finally {
    lease.release(); // the zone owns a copy of the audio
  }
}

/** Sets or clears ("") a pad's choke group: one Undo step. */
export function setChokeGroup(app: App, trackId: string, zoneId: string, group: string): void {
  const track = trackOf(app, trackId);
  if (!track) return;
  app.project.edit(
    t("pads.undo.choke", { pad: track.sampler?.zones.find((z) => z.id === zoneId)?.name ?? zoneId }),
    () =>
      app.project.setTrackSampler(trackId, {
        zones: zoneInputs(track, (z) => {
          if (z.id !== zoneId) return z;
          const { chokeGroup: _old, ...rest } = z;
          return group ? { ...rest, chokeGroup: group } : rest;
        }),
      }),
    { author: app.author },
  );
}

/** The last manual hit, so the pads can light up (notes are on the track's own keys). */
export const lastHit = cell<{ trackId: string; note: number; at: number } | null>(null);

/** A manual hit: the track's note through the live voices of its sampler (or its plug-in), choke groups applied. */
export function hitPad(app: App, trackId: string, note: number, velocity = 1): void {
  const track = trackOf(app, trackId);
  if (!track) return;
  lastHit.value = { trackId, note, at: performance.now() };
  const device = track.devices[0];
  const host = device ? app.ws.host(device.id) : undefined;
  if (host) {
    void app.ctx.resume();
    host.noteOn(note, { velocity });
    window.setTimeout(() => host.noteOff(note), 250);
    return;
  }
  auditionNote(app, trackId, note, velocity, 0.4);
}

const installed = new WeakSet<App>();

/**
 * MIDI notes on a pad's key hit that pad while the Pads tab is open. Once the shared keyboard is open (it is, as soon as MIDI is granted) it
 * already plays hardware notes on its target track through the same live voices, so the pads then only light up, and only when that target
 * is the pad track; without it the pads play the note themselves.
 */
export function installPadMidi(app: App): void {
  if (installed.has(app)) return;
  installed.add(app);
  midiService(app).access.inputs.forEach((input) => {
    input.addEventListener("midimessage", (e: Event) => {
      if (app.ui.dock.value !== "pads") return;
      const data = (e as MIDIMessageEvent).data;
      if (!data || data.length < 3 || (data[0]! & 0xf0) !== 0x90 || data[2]! === 0) return;
      const track = padTrack(app);
      const note = data[1]!;
      if (!track || !padZones(track).some((z) => note >= z.lowNote && note <= z.highNote)) return;
      if (!liveKeyboardOpen(app)) return hitPad(app, track.id, note, data[2]! / 127);
      const route = settings.midiRoute.value;
      const target = route === "follow" || !app.project.tracks.some((tr) => tr.id === route) ? app.ui.selectedTrackId.value : route;
      if (target === track.id) lastHit.value = { trackId: track.id, note, at: performance.now() };
    });
  });
}
