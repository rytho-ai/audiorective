import { captureDeviceState } from "../src/model";
import { describe, expect, test } from "vitest";
import { effect } from "@audiorective/core";
import { AudioMedia, MidiClip, Project, ProjectSession, defineExtension, sessionFor, type AudioClip } from "../src";
import * as modelSourceModule from "../src/model.ts?raw";
import * as sessionSourceModule from "../src/session.ts?raw";
import { coverageGaps, watch } from "../../../scripts/tracking-coverage.mjs";
const trackedChain = defineExtension({ id: "tracking.chain", defaultValue: (): number[] => [] });
const trackedSummary = defineExtension({ id: "tracking.summary", defaultValue: (): number[] => [], summary: (data) => ({ count: data.length }) });

const touchedProject = new Set<string>();
const touchedClip = new Set<string>();
const touchedSession = new Set<string>();

type Ctx = {
  project: Project;
  session: ProjectSession;
  sceneId: string;
  trackId: string;
  audioTrackId: string;
  busId: string;
  deviceId: string;
  clip: MidiClip;
  beatClip: MidiClip;
  audioClipId: string;
};

const media = () => new AudioMedia(new Blob([new Uint8Array(400)]), 100, 1, 100);
const filter = { id: "f", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 800, q: 1 } as const;
const macros = [{ id: "tone", value: 0.4, targets: [{ slotId: "f", parameter: "frequency", min: 200, max: 8000, scale: "exponential" }] }] as const;

function fixture(): Ctx {
  const project = watch(new Project({ bpm: 120 }), touchedProject);
  const trackId = project.addTrack("Keys", "midi").id;
  const audioTrackId = project.addTrack("Audio", "audio").id;
  const clip = watch(project.addMidiClip(trackId, { duration: 1, notes: [] }, 2), touchedClip);
  const beatClip = watch(project.addMidiClip(trackId, { duration: 1, notes: [] }, 8), touchedClip);
  const audioClipId = project.addAudioClip(audioTrackId, { sampleRate: 8000, channels: [new Float32Array(800)] }, 0).id;
  const busId = project.addTrack("Bus", "bus").id;
  const deviceId = project.addDevice(trackId, {
    kind: "webclap",
    pluginId: "q",
    name: "Q",
    vendor: "v",
    version: "1",
    bundleUrl: "/q",
    parameters: [{ id: "1", name: "Cutoff", min: 0, max: 10, default: 5, value: 5 }],
  }).id;
  const session = watch(sessionFor(project), touchedSession);
  const sceneId = session.addScene({ name: "Intro" }).id;
  session.setMidiClip({ trackId, sceneId }, { duration: 1, notes: [] });
  return { project, session, sceneId, trackId, audioTrackId, busId, deviceId, clip, beatClip, audioClipId };
}

/** Each public stateful reader is read inside an effect, changed through the owner's public method, and must re-run with a new value. */
const rows: Array<{ name: string; read: (ctx: Ctx) => unknown; mutate: (ctx: Ctx) => void }> = [
  { name: "Project.title", read: (c) => c.project.title, mutate: (c) => c.project.setTitle("Renamed") },
  { name: "Project.tracks (addTrack)", read: (c) => c.project.tracks, mutate: (c) => void c.project.addTrack("More", "audio") },
  { name: "Project.tracks (setTrackVolume)", read: (c) => c.project.tracks[0].volume, mutate: (c) => c.project.setTrackVolume(c.trackId, 0.2) },
  { name: "Project.tracks (setTrackName)", read: (c) => c.project.tracks[0].name, mutate: (c) => c.project.setTrackName(c.trackId, "Lead") },
  { name: "Project.tracks (setTrackColor)", read: (c) => c.project.tracks[0].color, mutate: (c) => c.project.setTrackColor(c.trackId, "#e5484d") },
  { name: "Project.tracks (moveTrack)", read: (c) => c.project.tracks.map((track) => track.id), mutate: (c) => c.project.moveTrack(c.trackId, 1) },
  { name: "Project.tracks (setTrackMuted)", read: (c) => c.project.tracks[0].muted, mutate: (c) => c.project.setTrackMuted(c.trackId, true) },
  { name: "Project.tracks (setTrackSolo)", read: (c) => c.project.tracks[0].solo, mutate: (c) => c.project.setTrackSolo(c.trackId, true) },
  { name: "Project.tracks (setTrackPan)", read: (c) => c.project.tracks[0].pan, mutate: (c) => c.project.setTrackPan(c.trackId, 0.5) },
  {
    name: "Project.tracks (setTrackEffects)",
    read: (c) => c.project.tracks[0].effects,
    mutate: (c) => c.project.setTrackEffects(c.trackId, [{ id: "f", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 800, q: 1 }]),
  },
  {
    name: "Project.tracks (setTrackGenerator)",
    read: (c) => c.project.tracks[0].generator,
    mutate: (c) =>
      c.project.setTrackGenerator(c.trackId, {
        generator: "test.gen",
        seed: 1,
        parameters: [{ id: "density", name: "Density", min: 0, max: 1, default: 0.5, value: 0.5 }],
      }),
  },
  {
    name: "Project.tracks (setVolumeAutomation)",
    read: (c) => c.project.tracks[0].volumeAutomation,
    mutate: (c) => c.project.setVolumeAutomation(c.trackId, [{ time: 0, value: 1, shape: "linear" }]),
  },
  {
    name: "Project.tracks (setParameterAutomation)",
    read: (c) => c.project.tracks[0].parameterAutomation,
    mutate: (c) => {
      c.project.setTrackEffects(c.trackId, [
        {
          id: "c",
          type: "custom",
          effect: "demo.gain",
          enabled: true,
          wet: 1,
          parameters: [{ id: "amount", name: "Amount", min: 0, max: 4, default: 1, value: 1 }],
        },
      ]);
      c.project.setParameterAutomation(`${c.trackId}:c`, "amount", [{ time: 0, value: 1, shape: "linear" }]);
    },
  },
  {
    name: "Project.tracks (setControllerLane)",
    read: (c) => c.project.tracks[0].controllerLanes,
    mutate: (c) =>
      c.project.setControllerLane(c.trackId, {
        expression: "channelController",
        channel: 0,
        controller: 64,
        points: [{ time: 0, value: 127, shape: "hold" }],
      }),
  },
  {
    name: "Project.tracks (addDevice)",
    read: (c) => c.project.tracks[0].devices,
    mutate: (c) => void c.project.addDevice(c.trackId, { kind: "webclap", pluginId: "p", name: "P", vendor: "v", version: "1", bundleUrl: "/p" }),
  },
  { name: "Project.tracks (removeTrack)", read: (c) => c.project.tracks, mutate: (c) => c.project.removeTrack(c.audioTrackId) },
  { name: "Project.tracks (removeClip)", read: (c) => c.project.tracks[1].clips, mutate: (c) => c.project.removeClip(c.audioClipId) },
  { name: "Project.tracks (splitClip)", read: (c) => c.project.tracks[1].clips, mutate: (c) => void c.project.splitClip(c.audioClipId, 0.05) },
  {
    name: "Project.tracks (resizeClip)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => void c.project.resizeClip(c.audioClipId, { end: 0.05 }),
  },
  {
    name: "Project.tracks (setClipSourceRange)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => void c.project.setClipSourceRange(c.audioClipId, { start: 0, end: 0.05 }),
  },
  {
    name: "Project.clipRecording (removeTrack)",
    read: (c) => {
      try {
        return c.project.clipRecording(c.audioClipId);
      } catch {
        return "gone";
      }
    },
    mutate: (c) => c.project.removeTrack(c.audioTrackId),
  },
  { name: "Project.tracks (duplicateClip)", read: (c) => c.project.tracks[1].clips, mutate: (c) => void c.project.duplicateClip(c.audioClipId, 1) },
  {
    name: "Project.linkedClips (duplicateClip linked)",
    read: (c) => c.project.linkedClips(c.clip.id).map(({ id }) => id),
    mutate: (c) => void c.project.duplicateClip(c.clip.id, 5, { linked: true }),
  },
  {
    name: "Project.tracks (setClipLoop)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => c.project.setClipLoop(c.audioClipId, { startSeconds: 0, endSeconds: 0.05 }),
  },
  {
    name: "Project.tracks (setClipWarp)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => void c.project.setClipWarp(c.audioClipId, { mode: "stretch" }),
  },
  { name: "Project.masterVolume", read: (c) => c.project.masterVolume, mutate: (c) => c.project.setMasterVolume(0.3) },
  {
    name: "Project.tuning",
    read: (c) => c.project.tuning,
    mutate: (c) => c.project.setTuning({ reference: { key: 60, hz: 261.6256 }, period: 1200, degrees: [0, 600] }),
  },
  {
    name: "Project.tracks (setTrackTuning)",
    read: (c) => c.project.tracks[0].tuning,
    mutate: (c) => c.project.setTrackTuning(c.trackId, { reference: { key: 60, hz: 261.6256 }, period: 1200, degrees: [0, 600] }),
  },
  {
    name: "Project.tracks (setTrackSampler)",
    read: (c) => c.project.tracks[0].sampler,
    mutate: (c) => c.project.setTrackSampler(c.trackId, { zones: [{ audio: { sampleRate: 48000, channels: [new Float32Array(8)] } }] }),
  },
  {
    name: "Project.tracks (setTrackPatch)",
    read: (c) => c.project.tracks[0].patch,
    mutate: (c) => c.project.setTrackPatch(c.trackId, { patch: { version: 1, modules: [{ id: "keys", type: "midi-to-cv" }], cables: [] } }),
  },
  {
    name: "Project.tracks (editPatch)",
    read: (c) => c.project.tracks[0].patch,
    mutate: (c) => {
      c.project.setTrackPatch(c.trackId, { patch: { version: 1, modules: [], cables: [] } });
      c.project.editPatch({ trackId: c.trackId }, { version: 1, modules: [{ id: "keys", type: "midi-to-cv" }], cables: [] });
    },
  },
  {
    name: "Project.tracks (addTrackModulator)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => void c.project.addTrackModulator(c.trackId, { type: "lfo" }),
  },
  {
    name: "Project.tracks (removeTrackModulator)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => {
      c.project.addTrackModulator(c.trackId, { type: "lfo", id: "lfo" });
      c.project.removeTrackModulator(c.trackId, "lfo");
    },
  },
  {
    name: "Project.tracks (setTrackModulatorParam)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => {
      c.project.addTrackModulator(c.trackId, { type: "lfo", id: "lfo" });
      c.project.setTrackModulatorParam(c.trackId, "lfo", "rate", 3);
    },
  },
  {
    name: "Project.tracks (editModulation)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => c.project.editModulation(c.trackId, { version: 1, modules: [{ id: "lfo", type: "lfo" }], cables: [] }),
  },
  {
    name: "Project.tracks (setTrackModulation)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => c.project.setTrackModulation(c.trackId, { patch: { version: 1, modules: [{ id: "lfo", type: "lfo" }], cables: [] }, routes: [] }),
  },
  {
    name: "Project.tracks (addTrackModulationRoute)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => {
      c.project.setTrackEffects(c.trackId, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 800, q: 1 }]);
      c.project.addTrackModulator(c.trackId, { type: "lfo", id: "lfo" });
      c.project.addTrackModulationRoute(c.trackId, { from: "lfo.sin", to: "lp.frequency" });
    },
  },
  {
    name: "Project.tracks (removeTrackModulationRoute)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => {
      c.project.setTrackEffects(c.trackId, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 800, q: 1 }]);
      c.project.addTrackModulator(c.trackId, { type: "lfo", id: "lfo" });
      c.project.addTrackModulationRoute(c.trackId, { from: "lfo.sin", to: "lp.frequency" });
      c.project.removeTrackModulationRoute(c.trackId, "lfo.sin", "lp.frequency");
    },
  },
  {
    name: "Project.tracks (setTrackModulationDepth)",
    read: (c) => c.project.tracks[0].modulation,
    mutate: (c) => {
      c.project.setTrackEffects(c.trackId, [{ id: "lp", type: "filter", enabled: true, wet: 1, mode: "lowpass", frequency: 800, q: 1 }]);
      c.project.addTrackModulator(c.trackId, { type: "lfo", id: "lfo" });
      c.project.addTrackModulationRoute(c.trackId, { from: "lfo.sin", to: "lp.frequency" });
      c.project.setTrackModulationDepth(c.trackId, "lfo.sin", "lp.frequency", 0.5);
    },
  },
  {
    name: "Project.hasFileBackedAudio",
    read: (c) => c.project.hasFileBackedAudio,
    mutate: (c) => void c.project.addAudioMediaClip(c.audioTrackId, media(), 0),
  },
  {
    name: "Project.tracks (addAudioMediaClip)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => void c.project.addAudioMediaClip(c.audioTrackId, media(), 1),
  },
  {
    name: "Project.tracks (addMidiTake)",
    read: (c) => c.project.tracks[0].clips,
    mutate: (c) => void c.project.addMidiTake(c.trackId, { duration: 1, notes: [], startTime: 0, endTime: 1, events: [] }, 2),
  },
  {
    name: "Project.tracks (applyAudioClipStretch)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) =>
      void c.project.applyAudioClipStretch(c.project.tracks[1].clips[0] as AudioClip, 2, { sampleRate: 8000, channels: [new Float32Array(1600)] }),
  },
  {
    name: "Project.tracks (setAudioClipEnvelope)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => void c.project.setAudioClipEnvelope(c.audioClipId, { gain: 0.5, fadeIn: 0, fadeOut: 0 }),
  },
  {
    name: "Project.tracks (setAudioClipGainAutomation)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => void c.project.setAudioClipGainAutomation(c.audioClipId, [{ time: 0, value: 0.5, shape: "linear" }]),
  },
  {
    name: "Project.tracks (setTrackRouting)",
    read: (c) => c.project.tracks[0].routing,
    mutate: (c) => c.project.setTrackRouting(c.trackId, { outputBusId: c.busId, sends: [] }),
  },
  {
    name: "Project.tracks (setTrackSendGain)",
    read: (c) => c.project.tracks[0].routing,
    mutate: (c) => {
      c.project.setTrackRouting(c.trackId, { outputBusId: null, sends: [{ busId: c.busId, gain: 0.5 }] });
      c.project.setTrackSendGain(c.trackId, c.busId, 0.25);
    },
  },
  {
    name: "Project.tracks (parameterAutomationTarget)",
    read: (c) => c.project.tracks[0].parameterAutomation,
    mutate: (c) => {
      const target = c.project.parameterAutomationTarget(`${c.trackId}::mixer`, "pan");
      c.project.setParameterAutomation(`${c.trackId}::mixer`, "pan", [{ time: 0, value: target.max, shape: "hold" }]);
    },
  },
  {
    name: "Project.tracks (setTrackEffectPreset)",
    read: (c) => c.project.tracks[0].effectMacros,
    mutate: (c) => c.project.setTrackEffectPreset(c.trackId, { effects: [filter], macros }),
  },
  {
    name: "Project.trackSidechains (setEffectSidechain)",
    read: (c) => c.project.trackSidechains(c.trackId),
    mutate: (c) => {
      c.project.setTrackEffects(c.trackId, [filter]);
      c.project.setEffectSidechain(c.trackId, "f", "sidechain", { trackId: c.audioTrackId });
    },
  },
  {
    name: "Project.sidechainSources",
    read: (c) => (c.project.tracks[0].effects.length ? c.project.sidechainSources(c.trackId, "f", "sidechain") : null),
    mutate: (c) => c.project.setTrackEffects(c.trackId, [filter]),
  },
  {
    name: "Project.tracks (setTrackMacroValue)",
    read: (c) => {
      const macro = c.project.tracks[0].effectMacros[0];
      return macro?.value ?? null;
    },
    mutate: (c) => {
      c.project.setTrackEffectPreset(c.trackId, { effects: [filter], macros });
      c.project.setTrackMacroValue(c.trackId, "tone", 0.9);
    },
  },
  {
    name: "Project.tracks (setDeviceState)",
    read: (c) => c.project.tracks[0].devices[0].state,
    mutate: (c) => c.project.setDeviceState(c.deviceId, new Uint8Array([1, 2, 3])),
  },
  {
    name: "Project.tracks (setDeviceParameter)",
    read: (c) => c.project.tracks[0].devices[0].parameters,
    mutate: (c) => c.project.setDeviceParameter(c.deviceId, "1", 7),
  },
  {
    name: "Project.tracks (moveDevice)",
    read: (c) => c.project.tracks[0].devices,
    mutate: (c) => {
      c.project.addDevice(c.trackId, { kind: "webclap", pluginId: "r", name: "R", vendor: "v", version: "1", bundleUrl: "/r" });
      c.project.moveDevice(c.deviceId, 1);
    },
  },
  { name: "Project.tracks (removeDevice)", read: (c) => c.project.tracks[0].devices, mutate: (c) => c.project.removeDevice(c.deviceId) },
  { name: "Project.bpm (setTempoChanges)", read: (c) => c.project.bpm, mutate: (c) => c.project.setTempoChanges([{ beat: 0, bpm: 90 }]) },
  { name: "Project.tempoMap", read: (c) => c.project.tempoMap, mutate: (c) => c.project.setTempoChanges([{ beat: 4, bpm: 60 }]) },
  {
    name: "Project.signature (setTimeSignatureChanges)",
    read: (c) => c.project.signature,
    mutate: (c) => c.project.setTimeSignatureChanges([{ beat: 0, numerator: 3, denominator: 4 }]),
  },
  {
    name: "Project.meterMap",
    read: (c) => c.project.meterMap,
    mutate: (c) => c.project.setTimeSignatureChanges([{ beat: 8, numerator: 3, denominator: 4 }]),
  },
  {
    name: "Project.clipName (setClipName)",
    read: (c) => c.project.clipName(c.audioClipId) ?? null,
    mutate: (c) => c.project.setClipName(c.audioClipId, "Hook"),
  },
  {
    name: "Project.overview (setTrackName)",
    read: (c) => c.project.overview().tracks[0].name,
    mutate: (c) => c.project.setTrackName(c.trackId, "Lead"),
  },
  {
    name: "Project.findMarker (setMarkers)",
    read: (c) => c.project.findMarker({ name: "Hook" })?.time ?? null,
    mutate: (c) => c.project.setMarkers([{ time: 1, name: "Hook" }]),
  },
  {
    name: "Project.findClips (duplicateClip)",
    read: (c) => c.project.findClips({ trackId: c.audioTrackId }).length,
    mutate: (c) => void c.project.duplicateClip(c.audioClipId, 1),
  },
  {
    name: "Project.cells.version (applyEdits)",
    read: (c) => c.project.cells.version.value,
    mutate: (c) =>
      void c.project.applyEdits({
        expectedVersion: c.project.cells.version.value,
        label: "Move",
        ops: [{ type: "moveClip", clip: { clipId: c.audioClipId }, position: { atBeat: 4 } }],
      }),
  },
  {
    name: "Project.cells.history (edit)",
    read: (c) => c.project.cells.history.value,
    mutate: (c) => c.project.edit("Move", () => c.project.moveClip(c.audioClipId, c.audioTrackId, 3)),
  },
  {
    name: "Project.cells.historyEntries (edit)",
    read: (c) => c.project.cells.historyEntries.value,
    mutate: (c) => c.project.edit("Move", () => c.project.moveClip(c.audioClipId, c.audioTrackId, 3), { author: "ann" }),
  },
  {
    name: "Project.cells.historyEntries (undo by author)",
    read: (c) => c.project.cells.historyEntries.value,
    mutate: (c) => {
      c.project.edit("Move", () => c.project.moveClip(c.audioClipId, c.audioTrackId, 3), { author: "ann" });
      c.project.undo({ author: "ann" });
    },
  },
  {
    name: "Project.tracks (undo)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => {
      c.project.edit("Move", () => c.project.moveClip(c.audioClipId, c.audioTrackId, 3));
      c.project.undo();
    },
  },
  {
    name: "Project.tracks (redo)",
    read: (c) => c.project.tracks[1].clips,
    mutate: (c) => {
      c.project.edit("Move", () => c.project.moveClip(c.audioClipId, c.audioTrackId, 3));
      c.project.undo();
      c.project.redo();
    },
  },
  {
    name: "Project.cells.history (clearHistory)",
    read: (c) => c.project.cells.history.value,
    mutate: (c) => {
      c.project.edit("Move", () => c.project.moveClip(c.audioClipId, c.audioTrackId, 3));
      c.project.clearHistory();
    },
  },
  {
    name: "Project.tracks (captureDeviceState)",
    read: (c) => c.project.tracks[0].devices[0].state,
    mutate: (c) => captureDeviceState(c.project, c.deviceId, new Uint8Array([4])),
  },
  { name: "Project.markers", read: (c) => c.project.markers, mutate: (c) => c.project.setMarkers([{ time: 1, name: "A" }]) },
  {
    name: "Project.extensionSummaries (data)",
    read: (c) => (c.project.extension(trackedSummary), c.project.extensionSummaries()),
    mutate: (c) => c.project.extension(trackedSummary).set([1]),
  },
  {
    name: "Project.extension (value)",
    read: (c) => c.project.extension(trackedChain).value,
    mutate: (c) => c.project.extension(trackedChain).set([1]),
  },
  { name: "ProjectSession.scenes (addScene)", read: (c) => c.session.scenes, mutate: (c) => void c.session.addScene() },
  { name: "ProjectSession.scenes (renameScene)", read: (c) => c.session.scenes, mutate: (c) => c.session.renameScene(c.sceneId, "Verse") },
  { name: "ProjectSession.scenes (removeScene)", read: (c) => c.session.scenes, mutate: (c) => c.session.removeScene(c.sceneId) },
  { name: "ProjectSession.scenes (duplicateScene)", read: (c) => c.session.scenes, mutate: (c) => void c.session.duplicateScene(c.sceneId) },
  {
    name: "ProjectSession.scenes (moveScene)",
    read: (c) => c.session.scenes.map((scene) => scene.id).join(),
    mutate: (c) => {
      const other = c.session.addScene().id;
      c.session.moveScene(other, 0);
    },
  },
  {
    name: "ProjectSession.clipAt (setMidiClip)",
    read: (c) => c.session.clipAt({ trackId: c.trackId, sceneId: c.sceneId }),
    mutate: (c) => void c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 1, notes: [] }),
  },
  {
    name: "ProjectSession.clipAt (setAudioClip)",
    read: (c) => c.session.clipAt({ trackId: c.audioTrackId, sceneId: c.sceneId }),
    mutate: (c) =>
      void c.session.setAudioClip({ trackId: c.audioTrackId, sceneId: c.sceneId }, { sampleRate: 8000, channels: [new Float32Array(80)] }),
  },
  {
    name: "ProjectSession.midiClipAt (setMidiClip)",
    read: (c) => c.session.midiClipAt({ trackId: c.trackId, sceneId: c.sceneId }),
    mutate: (c) => void c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 1, notes: [] }),
  },
  {
    name: "ProjectSession.audioClipAt (setAudioClip)",
    read: (c) => c.session.audioClipAt({ trackId: c.audioTrackId, sceneId: c.sceneId }),
    mutate: (c) =>
      void c.session.setAudioClip({ trackId: c.audioTrackId, sceneId: c.sceneId }, { sampleRate: 8000, channels: [new Float32Array(80)] }),
  },
  {
    name: "ProjectSession.sceneBeats (setMidiClip)",
    read: (c) => c.session.sceneBeats(c.sceneId),
    mutate: (c) => void c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 6, notes: [] }),
  },
  {
    name: "ProjectSession.clipAt (moveClip)",
    read: (c) => c.session.clipAt({ trackId: c.trackId, sceneId: c.sceneId }),
    mutate: (c) => {
      const other = c.session.addScene().id;
      c.session.setMidiClip({ trackId: c.trackId, sceneId: other }, { duration: 1, notes: [] });
      c.session.moveClip({ trackId: c.trackId, sceneId: other }, { trackId: c.trackId, sceneId: c.sceneId });
    },
  },
  {
    name: "ProjectSession.clipAt (clearSlot)",
    read: (c) => c.session.clipAt({ trackId: c.trackId, sceneId: c.sceneId }),
    mutate: (c) => c.session.clearSlot({ trackId: c.trackId, sceneId: c.sceneId }),
  },
  {
    name: "Project.tracks (copyToArrangement)",
    read: (c) => c.project.tracks[0].clips,
    mutate: (c) => {
      c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 1, notes: [] });
      c.session.copyToArrangement({ trackId: c.trackId, sceneId: c.sceneId }, { atBeat: 4 });
    },
  },
  {
    name: "ProjectSession.clipAt (copyToSlot)",
    read: (c) => c.session.clipAt({ trackId: c.trackId, sceneId: c.sceneId }),
    mutate: (c) => void c.session.copyToSlot(c.clip.id, { trackId: c.trackId, sceneId: c.sceneId }, { linked: true }),
  },
  {
    name: "Project.linkedClips (copyToSlot)",
    read: (c) => c.project.linkedClips(c.clip.id),
    mutate: (c) => void c.session.copyToSlot(c.clip.id, { trackId: c.trackId, sceneId: c.sceneId }, { linked: true }),
  },
  { name: "Project.cells.revision", read: (c) => c.project.cells.revision.value, mutate: (c) => c.project.setTitle("Revised") },
  {
    name: "Project.clipTimeSeconds (tempo change)",
    read: (c) => c.project.clipTimeSeconds(c.beatClip),
    mutate: (c) => c.project.setTempoChanges([{ beat: 1, bpm: 60 }]),
  },
  {
    name: "Project.clipSpanSeconds (tempo change)",
    read: (c) => c.project.clipSpanSeconds(c.beatClip),
    mutate: (c) => c.project.setTempoChanges([{ beat: 1, bpm: 60 }]),
  },
  { name: "MidiClip.time", read: (c) => c.clip.time, mutate: (c) => c.project.moveClip(c.clip.id, c.trackId, 3) },
  {
    name: "Project.cells.content (note edit)",
    read: (c) => c.project.cells.content.value.midi.get(c.clip.id)?.notes,
    mutate: (c) => c.clip.midi.setNotes([{ id: "n", pitch: 60, velocity: 0.5, start: 0, duration: 1 }]),
  },
];

describe("Project and MidiClip public readers are tracked", () => {
  test.each(rows)("$name", ({ read, mutate }) => {
    const ctx = fixture();
    const seen: unknown[] = [];
    const stop = effect(() => void seen.push(read(ctx)));
    const first = seen[0];
    mutate(ctx);
    stop();
    expect(seen.length).toBeGreaterThan(1);
    expect(Object.is(seen[seen.length - 1], first)).toBe(false);
    ctx.project.dispose();
  });

  test("mutators called inside an effect do not subscribe it", () => {
    const { project, trackId, clip } = fixture();
    let runs = 0;
    const stop = effect(() => {
      runs++;
      project.setTitle("Inside");
      project.setTrackVolume(trackId, 0.5);
      project.moveClip(clip.id, trackId, 2);
    });
    expect(runs).toBe(1);
    project.setTitle("Outside");
    stop();
    expect(runs).toBe(1);
    project.dispose();
  });
});

/** Commands read content for their own logic; calling one inside a caller's effect must not subscribe that effect. */
const commands: Array<{ name: string; run: (ctx: Ctx) => unknown }> = [
  { name: "duplicateClip (audio)", run: (c) => c.project.duplicateClip(c.audioClipId, 2) },
  { name: "duplicateClip (midi)", run: (c) => c.project.duplicateClip(c.clip.id, 5) },
  { name: "duplicateClip (midi, linked)", run: (c) => c.project.duplicateClip(c.clip.id, 5, { linked: true }) },
  {
    name: "makeClipUnique",
    run: (c) => {
      c.project.duplicateClip(c.clip.id, 5, { linked: true });
      return c.project.makeClipUnique(c.clip.id);
    },
  },
  { name: "snapshot", run: (c) => c.project.snapshot().dispose() },
  { name: "resizeClip (midi)", run: (c) => c.project.resizeClip(c.clip.id, { end: c.clip.time + 0.5 }) },
  { name: "splitClip (midi)", run: (c) => c.project.splitClip(c.clip.id, 0.5) },
  { name: "resizeClip (audio)", run: (c) => c.project.resizeClip(c.audioClipId, { end: 0.05 }) },
  { name: "setClipSourceRange (audio)", run: (c) => c.project.setClipSourceRange(c.audioClipId, { start: 0, end: 0.05 }) },
  { name: "setClipLoop (audio)", run: (c) => c.project.setClipLoop(c.audioClipId, { startSeconds: 0, endSeconds: 0.05 }) },
  { name: "setClipLoop (midi)", run: (c) => c.project.setClipLoop(c.clip.id, { startBeat: 0, endBeat: 0.5 }) },
  { name: "splitClip (audio)", run: (c) => c.project.splitClip(c.audioClipId, 0.05) },
  { name: "rippleDelete", run: (c) => c.project.rippleDelete({ startSeconds: 0.02, endSeconds: 0.04 }, { crossfade: 0.01 }) },
  { name: "MidiClip.playbackEvents", run: (c) => c.clip.playbackEvents() },
  { name: "moveDevice", run: (c) => c.project.moveDevice(c.deviceId, 0) },
  {
    name: "setEffectSidechain",
    run: (c) => {
      c.project.setTrackEffects(c.trackId, [filter]);
      return c.project.setEffectSidechain(c.trackId, "f", "sidechain", { trackId: c.audioTrackId });
    },
  },
  { name: "setDeviceParameter", run: (c) => c.project.setDeviceParameter(c.deviceId, "1", 8) },
  { name: "ProjectSession.addScene", run: (c) => c.session.addScene() },
  { name: "ProjectSession.moveScene", run: (c) => c.session.moveScene(c.session.addScene().id, 0) },
  {
    name: "ProjectSession.setMidiClip",
    run: (c) => c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 1, notes: [] }),
  },
  {
    name: "ProjectSession.duplicateScene",
    run: (c) => {
      c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 1, notes: [] });
      return c.session.duplicateScene(c.sceneId);
    },
  },
  {
    name: "ProjectSession.copyToArrangement",
    run: (c) => {
      c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 1, notes: [] });
      return c.session.copyToArrangement({ trackId: c.trackId, sceneId: c.sceneId }, { atBeat: 4 });
    },
  },
  {
    name: "ProjectSession.copyToSlot",
    run: (c) => c.session.copyToSlot(c.clip.id, { trackId: c.trackId, sceneId: c.sceneId }, { linked: true }),
  },
  {
    name: "setClipLoop (slot clip)",
    run: (c) =>
      c.project.setClipLoop(c.session.setMidiClip({ trackId: c.trackId, sceneId: c.sceneId }, { duration: 2, notes: [] }).id, {
        startBeat: 0,
        endBeat: 1,
      }),
  },
];

describe("Project commands do not subscribe a calling effect", () => {
  test.each(commands)("$name", ({ run }) => {
    const ctx = fixture();
    let runs = 0;
    const stop = effect(() => {
      runs++;
      run(ctx);
    });
    expect(runs).toBe(1);
    ctx.project.setTitle("Elsewhere");
    ctx.project.setTempoChanges([{ beat: 4, bpm: 90 }]);
    ctx.project.setMarkers([{ time: 1, name: "M" }]);
    ctx.project.addTrack("Another", "audio");
    for (const clip of [ctx.clip, ctx.beatClip]) {
      try {
        clip.midi.setNotes([]);
      } catch {
        // A command may have replaced and disposed the clip it read.
      }
    }
    stop();
    expect(runs).toBe(1);
    ctx.project.dispose();
  });
});

describe("Project has one store", () => {
  test("a multi-field edit is observed once, after it completes", () => {
    const { project } = fixture();
    const seen: number[] = [];
    const stop = effect(() => void seen.push(project.cells.revision.value));
    seen.length = 0;
    project.setTempoChanges([{ beat: 4, bpm: 60 }]);
    stop();
    expect(seen).toHaveLength(1);
    project.dispose();
  });
});

describe("every public Project, ProjectSession and MidiClip member is covered", () => {
  test("ProjectSession", () => {
    expect(coverageGaps(ProjectSession, sessionSourceModule.default, touchedSession, {})).toEqual([]);
  });
  test("Project", () => {
    expect(coverageGaps(Project, modelSourceModule.default, touchedProject, {})).toEqual([]);
  });
  test("MidiClip", () => {
    expect(
      coverageGaps(MidiClip, modelSourceModule.default, touchedClip, {
        events: "immutable copy of the construction-time source events; nothing changes it",
        dispose: "teardown owned by Project (removeClip, removeTrack, dispose); a disposed clip leaves the tracks it was removed from",
      }),
    ).toEqual([]);
  });
});
