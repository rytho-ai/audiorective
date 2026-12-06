import { defineModule } from "./module";
import { param } from "./module";
import { jack } from "./jack";

/**
 * Folds the voices of a `voices` input into a stereo pair: the visible fold-down a `voices` output needs before it reaches a mono input.
 * Voice `v` of `n` sits at pan `spread * (2v / (n - 1) - 1)` (voice 1 left, the last voice right; a single voice is centred) with a balance law: the near
 * side stays at full level and the far side falls to 0. `spread` 0 gives the plain sum on both sides. Voices are summed, never averaged.
 */
export const VoiceMix = defineModule({
  type: "voice-mix",
  title: "Voice mix",
  description: "Sums the voices of a voices input into a stereo pair, spread across the stereo field.",
  params: {
    level: param.number({ label: "Level", default: 1, min: 0, max: 2, unit: "x" }),
    spread: param.number({ label: "Spread", default: 0, min: 0, max: 1, unit: "%" }),
  },
  jacks: {
    in: jack.audioIn({ label: "In", description: "The voices to fold down.", voices: true }),
    left: jack.audioOut({ label: "Left" }),
    right: jack.audioOut({ label: "Right" }),
  },
  build: ({ context, jacks, params, signals, voices, sum }) => {
    const levelLeft = new GainNode(context, { gain: 0 });
    const levelRight = new GainNode(context, { gain: 0 });
    signals.level.connect(levelLeft.gain);
    signals.level.connect(levelRight.gain);
    levelLeft.connect(jacks.left);
    levelRight.connect(jacks.right);
    const nodes: AudioNode[] = [levelLeft, levelRight];
    let stop = () => {};
    if (voices === 1) {
      // one voice has no position to spread over
      const mono = sum(jacks.in);
      mono.connect(levelLeft);
      mono.connect(levelRight);
    } else {
      const split = new ChannelSplitterNode(context, { numberOfOutputs: voices });
      jacks.in.connect(split);
      const left: GainNode[] = [];
      const right: GainNode[] = [];
      for (let v = 0; v < voices; v++) {
        const l = new GainNode(context);
        const r = new GainNode(context);
        split.connect(l, v, 0);
        split.connect(r, v, 0);
        l.connect(levelLeft);
        r.connect(levelRight);
        left.push(l);
        right.push(r);
      }
      nodes.push(split, ...left, ...right);
      stop = params.spread.subscribe(
        (spread) => {
          for (let v = 0; v < voices; v++) {
            const pan = spread * ((2 * v) / (voices - 1) - 1);
            left[v]!.gain.value = Math.min(1, 1 - pan);
            right[v]!.gain.value = Math.min(1, 1 + pan);
          }
        },
        { immediate: true },
      );
    }
    return {
      dispose: () => {
        stop();
        for (const n of nodes) n.disconnect();
      },
    };
  },
});
