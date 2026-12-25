/** The browser's compressor, and some ways to set it. */
export interface Settings {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
}
export const original = (context: BaseAudioContext, settings: Settings) => {
  const node = new DynamicsCompressorNode(context, settings);
  return { input: node, output: node, control: {} };
};
const s = (threshold = -24, knee = 30, ratio = 12, attack = 0.003, release = 0.25): Settings => ({ threshold, knee, ratio, attack, release });
export const cases = [
  { name: "as it comes, steps of level", signal: "steps", settings: s(), limit: -60 },
  { name: "as it comes, drums", signal: "drums", settings: s(), limit: -60 },
  { name: "hard and quick, drums", signal: "drums", settings: s(-18, 0, 20, 0.001, 0.05), limit: -60 },
  { name: "soft and slow, noise", signal: "noise", settings: s(-40, 40, 3, 0.05, 0.6), limit: -60 },
];
