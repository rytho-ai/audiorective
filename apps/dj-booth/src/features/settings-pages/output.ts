// Main output device (Settings -> Audio). The whole app is one AudioContext, so its output is chosen with `AudioContext.setSinkId`
// (Chrome / Edge 110+). Where the method is missing, or the device is refused, the app stays on the system default and says why.
import type { App } from "../../core/app";
import { cell } from "@audiorective/core";

type SinkCtx = AudioContext & { setSinkId?: (id: string | { type: "none" }) => Promise<void>; sinkId?: string | { type: "none" } };

export interface OutputState {
  /** true when this browser can move the output */
  supported: boolean;
  /** i18n key + params for the line under the picker */
  statusKey: string;
  statusParams: Record<string, string>;
}

export const outputState = cell<OutputState>({ supported: true, statusKey: "settings.audio.main.status.default", statusParams: {} });

export function installOutputDevice(app: App): () => void {
  const ctx = app.ctx as SinkCtx;
  const set = (statusKey: string, statusParams: Record<string, string> = {}) =>
    (outputState.value = { supported: typeof ctx.setSinkId === "function", statusKey, statusParams });
  let skipNext = false;
  async function apply(id: string) {
    if (typeof ctx.setSinkId !== "function") {
      if (id) {
        skipNext = true;
        app.settings.outputDeviceId.value = "";
      }
      return set("settings.audio.main.status.unsupported");
    }
    try {
      await ctx.setSinkId(id);
      set(id ? "settings.audio.main.status.device" : "settings.audio.main.status.default", { device: await labelOf(id) });
    } catch (e) {
      // a stored device that is gone or refused: fall back to the system default, keep the reason
      const reason = String((e as Error).message ?? e);
      if (id) {
        skipNext = true; // the reset below is not a new choice: keep the failure text on screen
        app.settings.outputDeviceId.value = "";
        try {
          await ctx.setSinkId("");
        } catch {
          /* already on the default */
        }
      }
      set("settings.audio.main.status.failed", { reason });
    }
  }
  const stop = app.settings.outputDeviceId.subscribe(
    (id) => {
      if (skipNext) skipNext = false;
      else void apply(id);
    },
    { immediate: true },
  );
  return stop;
}

export async function labelOf(id: string): Promise<string> {
  try {
    const d = (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === "audiooutput" && x.deviceId === id);
    return d?.label || id;
  } catch {
    return id;
  }
}

export async function listOutputs(): Promise<{ id: string; label: string }[]> {
  const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audiooutput");
  return list.map((d, i) => ({ id: d.deviceId, label: d.label || `#${i + 1}` }));
}
