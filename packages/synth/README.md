# @audiorective/synth

Ready-made sound-making and modulating modules for Audiorective: `Vco` (band-limited saw, square, triangle and sine), `Lfo`, `Env` (ADSR), `Vca` and `Noise`. Each is a `defineModule` type in the `MidiToCv` signal convention (pitch 1 per octave with 0 = C4, gates 0 or 1), so it wires into `defineGraph` by jack or into a `@audiorective/rack`. Depends only on `@audiorective/core`. See the [synth documentation](../../docs/synth.md).
