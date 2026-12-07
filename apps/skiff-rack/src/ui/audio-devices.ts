import type { RackEngine } from "../engine/rack-engine";
import { t } from "../i18n";

/** the audio output devices the browser lists, shared by the audio popup and Settings */
export interface OutputDevices {
  devices: Array<{ id: string; label: string }>;
  /** the browser hides device names until it has audio permission */
  hidden: boolean;
}

/** whether this browser can send the AudioContext to a chosen device (Chrome: yes; Firefox and Safari: no) */
export const sinkSupported = (engine: RackEngine) => typeof (engine.ctx as AudioContext & { setSinkId?: unknown }).setSinkId === "function";

/** `selectAudioOutput` lets the person grant one device by name (Chrome) */
export const canPickOutput = () => !!(navigator.mediaDevices as MediaDevices & { selectAudioOutput?: unknown })?.selectAudioOutput;

export async function listOutputDevices(): Promise<OutputDevices> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    let n = 0;
    const devices = all
      .filter((d) => d.kind === "audiooutput" && d.deviceId !== "default")
      .map((d) => ({ id: d.deviceId, label: d.label || t("audio.deviceN", { n: ++n }) }));
    return { devices, hidden: all.some((d) => d.kind === "audiooutput" && d.deviceId !== "default" && !d.label) };
  } catch {
    return { devices: [], hidden: false };
  }
}

/** ask the browser for one output device by name, then route to it; resolves with a note when it cannot */
export async function pickOutput(engine: RackEngine): Promise<string> {
  try {
    const d = await (navigator.mediaDevices as MediaDevices & { selectAudioOutput(): Promise<MediaDeviceInfo> }).selectAudioOutput();
    return (await engine.setSink(d.deviceId)) ?? "";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
