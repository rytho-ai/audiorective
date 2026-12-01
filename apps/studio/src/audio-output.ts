/** Output-device choice for the one AudioContext (`setSinkId` where the browser has it). */
import { settings } from "./settings";
import { t } from "./i18n";

type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> };

export const supportsSink = (ctx: AudioContext): boolean => typeof (ctx as SinkContext).setSinkId === "function";
export const supportsPicker = (): boolean =>
  typeof (navigator.mediaDevices as { selectAudioOutput?: unknown } | undefined)?.selectAudioOutput === "function";

/** The output devices the browser lists (labels stay empty until the page has a media permission). */
export async function listOutputs(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  } catch {
    return [];
  }
}

/** Route the context to a device ("" = the system default). Rejects with the browser's reason. */
export async function setOutputDevice(ctx: AudioContext, id: string): Promise<void> {
  const c = ctx as SinkContext;
  if (!c.setSinkId) throw new Error(t("settings.audioOutputError"));
  await c.setSinkId(id);
  settings.audioOutputId.value = id;
}

/** At boot: go back to the device chosen last time; a device that is gone falls back to the default without a fuss. */
export async function restoreOutputDevice(ctx: AudioContext): Promise<void> {
  const id = settings.audioOutputId.value;
  if (!id || !supportsSink(ctx)) return;
  try {
    await (ctx as SinkContext).setSinkId!(id);
  } catch {
    settings.audioOutputId.value = "";
  }
}
