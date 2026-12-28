// Shared loop deck. Each page supplies a separate stereo AudioWorklet and its control messages.
import { BufferPlayer, encodeWav } from "@audiorective/core";
import { AudioRecorder } from "@audiorective/recorder";
import { demo } from "./demo";

export function deck(kind: string, url: string) {
  let audio: AudioContext, output: GainNode, analyser: AnalyserNode, fx: AudioWorkletNode, limiter: DynamicsCompressorNode, ready: Promise<void>;
  let source: BufferPlayer | undefined, fileClip: AudioBuffer | undefined;
  let cache: { part: number; bpm: number; buffer: AudioBuffer } | undefined;
  let recorder: AudioRecorder | undefined;
  let started = 0;
  async function boot() {
    if (!audio) {
      audio = new AudioContext({ latencyHint: "interactive" });
      output = audio.createGain();
      analyser = audio.createAnalyser();
      analyser.fftSize = 1024;
      limiter = audio.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 6;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.18;
      output.connect(limiter).connect(analyser).connect(audio.destination);
      ready = audio.audioWorklet.addModule(url).then(() => {
        fx = new AudioWorkletNode(audio, "mochi-" + kind, { outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
        fx.connect(output);
      });
    }
    if (audio.state !== "running") await audio.resume();
    await ready;
  }
  function stop() {
    const old = source;
    if (!old) return;
    source = undefined;
    old.params.volume.setTargetAtTime(0, audio.currentTime, 0.004);
    old.stop(audio.currentTime + 0.02);
    old.cells.isPlaying.subscribe(() => {
      if (!old.cells.isPlaying.value) old.dispose();
    });
  }
  function play(part: number, bpm: number) {
    if (source) return;
    if (part !== 4 && (!cache || cache.part !== part || cache.bpm !== bpm)) cache = { part, bpm, buffer: demo(audio, bpm, part) };
    const sample = part === 4 ? fileClip! : cache!.buffer;
    const level = part === 4 ? 0.78 : part === 1 ? 1.16 : part === 3 ? 1.3 : 0.95;
    const player = new BufferPlayer(audio, { buffer: sample, loop: true, volume: 0 });
    const gain = audio.createGain();
    gain.gain.value = level;
    player.connect(gain).connect(fx);
    if (kind === "play") {
      // Seed a full bar from the loop tail for a gesture on the very first beat.
      const length = Math.ceil((audio.sampleRate * 240) / bpm);
      const preroll = [0, 1].map((c) => {
        const data = sample.getChannelData(Math.min(c, sample.numberOfChannels - 1)),
          arr = new Float32Array(length);
        for (let j = 1; j <= length; j++)
          arr[length - j] = data[data.length - 1 - ((Math.ceil((j * sample.sampleRate) / audio.sampleRate) - 1) % data.length)] * level;
        return arr;
      });
      started = audio.currentTime;
      fx.port.postMessage(
        { preroll, startFrame: Math.round(started * audio.sampleRate) },
        preroll.map((x) => x.buffer),
      );
    }
    player.start(kind === "play" ? started : audio.currentTime);
    player.params.volume.setTargetAtTime(1, audio.currentTime, 0.004);
    source = player;
  }
  async function record(start: () => void) {
    const take = (recorder ??= new AudioRecorder(audio, { channels: 2 }));
    limiter.connect(take.input);
    await take.ready;
    const pending = take.record({ length: 120 });
    start();
    const blob = encodeWav(await pending);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "mochi-" + kind + "-" + Date.now() + ".wav";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  return {
    boot,
    play,
    elapsed: () => (source ? audio.currentTime - started : 0),
    stop,
    record,
    finish: () => recorder?.stop(),
    get analyser() {
      return analyser;
    },
    async decode(file: File) {
      await boot();
      const data = await audio.decodeAudioData(await file.arrayBuffer());
      if (data.duration < 0.05) throw new Error("Clip too short");
      return data;
    },
    load(clip: AudioBuffer) {
      fileClip = clip;
    },
    sync(volume: number, params: object) {
      if (!fx) return;
      output.gain.setTargetAtTime(volume, audio.currentTime, 0.012);
      fx.port.postMessage(params);
    },
  };
}
