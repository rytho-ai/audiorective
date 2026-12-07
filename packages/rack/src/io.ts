import { defineModule, jack, param } from "@audiorective/core";

const level = () => param.number({ default: 1, min: 0, max: 2, label: "Level" });

/**
 * The way a host's signal enters a patch: a stereo pass-through with a `level` param. A rack under a host (`createRack` with `host.input` and `input: AudioIn.type`) feeds the host's
 * signal (a DAW track's audio) into the `in` jack of each of these; patch the `out` jack on. Leave `in` unpatched: the host wires it.
 */
export const AudioIn = defineModule({
  type: "audio-in",
  title: "Audio In",
  description: "The signal that comes into the patch from its host, such as the audio of the track the patch is an insert on.",
  params: { level: level() },
  jacks: {
    in: jack.audioIn({ label: "In", description: "Fed by the host; leave it unpatched." }),
    out: jack.audioOut({ label: "Out" }),
  },
  build: ({ context, signals, jacks }) => {
    const gain = new GainNode(context, { gain: 0 });
    signals.level.connect(gain.gain);
    jacks.in.connect(gain).connect(jacks.out);
  },
});

/**
 * The way a second signal enters a patch from its host: the key an insert is steered by, such as another track's kick under a ducking patch. A stereo pass-through with a `level` param. A rack under a host
 * (`createRack` with `host.sidechain` and `sidechain: SidechainIn.type`) feeds the host's key signal into the `in` jack of each of these; patch the `out` jack on, usually to an envelope follower or a
 * module's control input. The key is only for steering: it reaches the output only when you cable it there. Leave `in` unpatched: the host wires it.
 */
export const SidechainIn = defineModule({
  type: "sidechain-in",
  title: "Sidechain In",
  description: "The key signal that comes into the patch from its host, such as the kick of another track that should duck this insert.",
  params: { level: level() },
  jacks: {
    in: jack.audioIn({ label: "In", description: "Fed by the host; leave it unpatched." }),
    out: jack.audioOut({ label: "Out" }),
  },
  build: ({ context, signals, jacks }) => {
    const gain = new GainNode(context, { gain: 0 });
    signals.level.connect(gain.gain);
    jacks.in.connect(gain).connect(jacks.out);
  },
});

/**
 * The way a patch leaves for its host: a stereo pass-through with a `level` param whose `out` feeds the host's destination (a rack made with `output: AudioOut.type`). `in` takes a stereo signal (an insert's audio);
 * `voices` takes a polyphonic one (an instrument's voices) and sums them, so one module serves both. A patch with no sound to send leaves it out.
 */
export const AudioOut = defineModule({
  type: "audio-out",
  title: "Audio Out",
  description: "The signal that leaves the patch for its host, such as the next insert of a DAW track.",
  params: { level: level() },
  jacks: {
    in: jack.audioIn({ label: "In", description: "A stereo signal, such as an insert's audio." }),
    voices: jack.audioIn({ label: "Voices", description: "A polyphonic signal: the voices are summed.", voices: true, copy: false }),
    out: jack.audioOut({ label: "Out", description: "Feeds the host's destination; patch it on if you also want the signal elsewhere." }),
  },
  build: ({ context, signals, jacks, sum }) => {
    const gain = new GainNode(context, { gain: 0 });
    signals.level.connect(gain.gain);
    jacks.in.connect(gain);
    sum(jacks.voices).connect(gain);
    gain.connect(jacks.out);
  },
});
