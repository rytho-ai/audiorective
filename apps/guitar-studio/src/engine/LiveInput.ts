import { AudioProcessor, cell, readonlyCell, type Cell, type ReadonlyCell } from "@audiorective/core";
import { MicrophoneInput } from "@audiorective/recorder";

export type LiveState = "closed" | "live" | "ended";

/** The guitar or microphone: getUserMedia with every voice-processing stage off, switchable between devices. */
export class LiveInput extends AudioProcessor<
  Record<never, never>,
  { state: ReadonlyCell<LiveState>; settings: ReadonlyCell<MediaTrackSettings | null> }
> {
  private readonly out: GainNode;
  private readonly stateCell: Cell<LiveState>;
  private readonly settingsCell: Cell<MediaTrackSettings | null>;
  private mic: MicrophoneInput | null = null;
  private generation = 0;
  private onEnded: (() => void) | null = null;

  constructor(context: BaseAudioContext) {
    const out = new GainNode(context);
    const state = cell<LiveState>("closed");
    const settings = cell<MediaTrackSettings | null>(null);
    super(context, () => ({ cells: { state: readonlyCell(state), settings: readonlyCell(settings) }, latency: 0 }));
    this.out = out;
    this.stateCell = state;
    this.settingsCell = settings;
  }

  get output(): GainNode {
    return this.out;
  }

  /** The open track's own report of what the browser applied (echoCancellation, noiseSuppression, autoGainControl, latency). */
  get settings(): MediaTrackSettings | null {
    return this.settingsCell.value;
  }

  /** Opens `deviceId` (or the system default for null) and returns the track's settings. Throws getUserMedia's DOMException unchanged. */
  async open(deviceId: string | null): Promise<MediaTrackSettings> {
    const generation = ++this.generation;
    const audio: MediaTrackConstraints & { latency?: ConstrainDouble } = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
      latency: { ideal: 0 },
    };
    if (deviceId) audio.deviceId = { exact: deviceId };
    const mic = await MicrophoneInput.open(this.context as AudioContext, { audio });
    if (generation !== this.generation) {
      mic.dispose();
      throw new DOMException("A newer open() replaced this one", "AbortError");
    }
    this.release();
    this.mic = mic;
    mic.connect(this.out);
    const track = mic.stream.getAudioTracks()[0]!;
    const onEnded = () => {
      if (this.mic === mic) this.stateCell.value = "ended";
    };
    track.addEventListener("ended", onEnded);
    this.onEnded = () => track.removeEventListener("ended", onEnded);
    const settings = track.getSettings();
    this.settingsCell.value = settings;
    this.stateCell.value = "live";
    return settings;
  }

  private release(): void {
    this.onEnded?.();
    this.onEnded = null;
    this.mic?.dispose();
    this.mic = null;
  }

  close(): void {
    this.generation++;
    this.release();
    this.settingsCell.value = null;
    this.stateCell.value = "closed";
  }

  override dispose(): void {
    this.close();
    super.dispose();
  }
}
