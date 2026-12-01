// Session sample library (素材): imported audio files, auditioned off the transport and placed as audio clips.
import { t } from "../../i18n";
import { SampleLibrary } from "@audiorective/samples";
import type { App } from "../../app";
import { liveOutput } from "../../live-bus";
import { snapBeat } from "../../layout";
import { toast } from "../../io/toast";

const libs = new WeakMap<App, SampleLibrary>();

/** One library per app (the session): its audition output joins the live bus, so the master meter and volume apply. */
export function sampleLibrary(app: App): SampleLibrary {
  let lib = libs.get(app);
  if (!lib) {
    lib = new SampleLibrary(app.ctx);
    lib.output.connect(liveOutput(app));
    libs.set(app, lib);
  }
  return lib;
}

export async function importSamples(app: App, files: File[]): Promise<void> {
  if (!files.length) return;
  try {
    void app.ctx.resume();
    await sampleLibrary(app).importFiles(files);
  } catch (err) {
    toast(t("devices.audition.importFailed", { error: err instanceof Error ? err.message : String(err) }), "error", 5000);
  }
}

/**
 * Copies a library sample into an audio clip on `trackId` (one undo step). `beat` defaults to the playhead.
 * The clip owns its PCM, so removing the library entry afterwards keeps it. Returns the clip id.
 */
export function placeSample(app: App, sampleId: string, trackId: string, beat?: number): string | null {
  const lib = sampleLibrary(app);
  const row = lib.state.value.rows.find((r) => r.id === sampleId);
  const track = app.project.tracks.find((t) => t.id === trackId);
  if (!row || row.status !== "ready" || !track || track.kind !== "audio") return null;
  const seconds = beat === undefined ? app.ws.position : app.project.tempoMap.beatToSeconds(Math.max(0, beat));
  const lease = lib.acquire(sampleId);
  let clipId: string | null = null;
  try {
    const { buffer } = lease;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice());
    app.project.edit(
      t("devices.audition.undoPlace", { name: row.name }),
      () => {
        clipId = app.project.addAudioClip(trackId, { sampleRate: buffer.sampleRate, channels }, seconds, { name: row.name }).id;
      },
      { author: app.author },
    );
  } finally {
    lease.release();
  }
  return clipId;
}

/** Beat under a pointer x inside an arrangement lane (the lane's rect already includes the horizontal scroll). */
export function laneBeat(app: App, lane: HTMLElement, clientX: number): number {
  const beat = (clientX - lane.getBoundingClientRect().left) / app.ui.pxPerBeat.value;
  return Math.max(0, snapBeat(beat, app.ui.snap.value));
}
