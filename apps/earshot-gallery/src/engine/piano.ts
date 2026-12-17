/** A soft tine attack followed by the slower decay of the fundamental. */
export function tine(phase: number, t: number) {
  const attack = Math.min(1, t / 0.008);
  return (
    attack *
    (Math.sin(phase + 0.42 * Math.exp(-9 * t) * Math.sin(phase * 2)) +
      0.19 * Math.sin(phase * 2.005) * Math.exp(-3 * t) +
      0.11 * Math.sin(phase * 4.02) * Math.exp(-8 * t))
  );
}

export function addPiano(buffer: AudioBuffer) {
  const sr = buffer.sampleRate;
  const samples = buffer.getChannelData(0);
  const beat = buffer.duration / 32;
  const chords = [
    [51, 55, 58, 62],
    [48, 51, 55, 58],
    [51, 55, 58, 60],
    [50, 53, 58, 60],
    [51, 55, 58, 63],
    [48, 51, 55, 60],
    [51, 55, 58, 62],
    [50, 53, 58, 65],
  ];
  function play(midi: number, at: number, level: number, length: number) {
    const first = Math.round(at * sr);
    const omega = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12);
    for (let i = 0; i < length * sr; i++) {
      const t = i / sr;
      const decay = Math.exp(-2.25 * t) * Math.min(1, (length - t) / 0.105);
      samples[(first + i) % samples.length] += level * tine(omega * t, t) * decay;
    }
  }
  chords.forEach((chord, bar) => {
    const downbeat = bar * 4 * beat;
    chord.forEach((note, i) => play(note, downbeat + 0.012 * i, 0.051, beat * 2.35));
    // Leave space for the player between the chord and its offbeat answer.
    const answer = downbeat + (bar % 2 === 0 ? 2.52 : 2.03) * beat;
    play(chord[1], answer, 0.031, beat);
    play(chord[3], answer + 0.015, 0.041, beat);
    if (bar === 3 || bar === 7) play(bar === 3 ? 62 : 58, downbeat + 3.5 * beat, 0.028, beat * 0.65);
  });
}
