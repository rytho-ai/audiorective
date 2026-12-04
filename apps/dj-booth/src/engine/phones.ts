// engine/phones.ts: the headphone cue. Two ways to hear a cue without the audience:
//   split   one output device: the left channel carries the cue (decks with CUE on, pre-fader, mixed with the master by `mix`), the right
//           carries the master in mono; the main output is silent. Needs a stereo-to-two-ears splitter cable or adapter.
//   device  a second output device: the cue goes to a MediaStreamAudioDestinationNode played by an <audio> element whose sink is chosen
//           with setSinkId (a second AudioContext would not share the clock). Where the browser has no setSinkId or the device is refused
//           the cue falls back to split and `status` says why.
import type { Strip } from "./strip";
import type { Channel } from "@audiorective/effects";

export type PhonesMode = "off" | "split" | "device";

export interface Phones {
  readonly mode: PhonesMode;
  /** 0 = cue only, 1 = master only in the headphones (equal power between) */
  mix: number;
  deviceId: string;
  /** one line for the Settings page and the popover: what is happening, or why a fallback was used */
  status: string;
  /** i18n key + params behind `status` so the UI can translate it */
  statusKey: string;
  statusParams: Record<string, string>;
  setMode(mode: PhonesMode, deviceId?: string): Promise<void>;
  applyMix(): void;
  /** the `mainOut` and `splitOut` gains, read by the headphone check */
  nodes: { mainOut: GainNode; splitOut: GainNode; cueLevel: GainNode };
}

export function createPhones(ctx: AudioContext, strips: Strip[], master: Channel, limiter: AudioNode, mainOut: GainNode): Phones {
  const cueSum = new GainNode(ctx);
  const cueIn = new GainNode(ctx);
  const cueMaster = new GainNode(ctx);
  const cueLevel = new GainNode(ctx, { gain: 0.8 });
  for (const s of strips) s.cueSend.connect(cueSum);
  cueSum.connect(cueIn);
  master.tap.connect(cueMaster);
  cueIn.connect(cueLevel);
  cueMaster.connect(cueLevel);
  const stream = new MediaStreamAudioDestinationNode(ctx);

  // split: cue (mono) on the left, master (mono) on the right, of the one output
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  const splitCue = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit" });
  const monoR = new GainNode(ctx, { channelCount: 1, channelCountMode: "explicit" });
  const splitOut = new GainNode(ctx, { gain: 0 });
  cueLevel.connect(splitCue);
  splitCue.connect(merger, 0, 0);
  limiter.connect(monoR);
  monoR.connect(merger, 0, 1);
  merger.connect(splitOut);
  splitOut.connect(ctx.destination);
  // the cue only goes where a mode sends it
  cueLevel.disconnect(splitCue);

  const t = () => ctx.currentTime;
  let audio: HTMLAudioElement | null = null;
  const route = (to: "split" | "main") => {
    mainOut.gain.setTargetAtTime(to === "main" ? 1 : 0, t(), 0.01);
    splitOut.gain.setTargetAtTime(to === "split" ? 1 : 0, t(), 0.01);
  };

  const phones: Phones = {
    mode: "off",
    mix: 0.5,
    deviceId: "",
    status: "",
    statusKey: "phones.status.off",
    statusParams: {},
    nodes: { mainOut, splitOut, cueLevel },
    applyMix() {
      cueIn.gain.setTargetAtTime(Math.cos((phones.mix * Math.PI) / 2), t(), 0.01);
      cueMaster.gain.setTargetAtTime(Math.sin((phones.mix * Math.PI) / 2), t(), 0.01);
    },
    async setMode(mode, deviceId = "") {
      const set = (m: PhonesMode, key: string, params: Record<string, string> = {}) => {
        (phones as { mode: PhonesMode }).mode = m;
        phones.statusKey = key;
        phones.statusParams = params;
      };
      cueLevel.disconnect();
      audio?.pause();
      if (mode === "split") {
        cueLevel.connect(splitCue);
        route("split");
        set("split", "phones.status.split");
      } else if (mode === "device") {
        try {
          cueLevel.connect(stream);
          route("main");
          audio ??= Object.assign(new Audio(), { autoplay: true });
          audio.srcObject = stream.stream;
          const sink = audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
          if (!sink.setSinkId) throw new Error("setSinkId is not available in this browser");
          await sink.setSinkId(deviceId);
          await audio.play();
          phones.deviceId = deviceId;
          set("device", "phones.status.device", { device: deviceId || "default" });
        } catch (e) {
          cueLevel.disconnect();
          cueLevel.connect(splitCue);
          route("split");
          set("split", "phones.status.fallback", { reason: String((e as Error).message ?? e) });
        }
      } else {
        route("main");
        set("off", "phones.status.off");
      }
    },
  };
  phones.applyMix();
  return phones;
}
