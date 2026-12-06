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
 * The way a patch leaves for its host: a stereo pass-through with a `level` param whose `out` feeds the host's destination (a rack made with `output: AudioOut.type`). A patch with
 * no sound to send leaves it out.
 */
export const AudioOut = defineModule({
  type: "audio-out",
  title: "Audio Out",
  description: "The signal that leaves the patch for its host, such as the next insert of a DAW track.",
  params: { level: level() },
  jacks: {
    in: jack.audioIn({ label: "In" }),
    out: jack.audioOut({ label: "Out", description: "Feeds the host's destination; patch it on if you also want the signal elsewhere." }),
  },
  build: ({ context, signals, jacks }) => {
    const gain = new GainNode(context, { gain: 0 });
    signals.level.connect(gain.gain);
    jacks.in.connect(gain).connect(jacks.out);
  },
});
