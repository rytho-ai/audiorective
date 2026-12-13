# Desire clusters: devtools-measures

## M1

Return the first eight harmonic levels in peak dBFS for a rendered steady note (mono Float32Array, sampleRate in Hz, f0 between 100 and 500 Hz). Frequencies may fall between FFT bins. Reject readings if the meter fails its self-check.

3 samples, mean LOC 36.7.

### Shapes

- **Factory-created meter with selfCheck then measure** (3; samples 1, 2, 3)

  ```ts
  const meter = createHarmonicMeter({
    sampleRate,
    harmonics: 8,
    units: "dBFS",
    amplitude: "peak",
    frequencyEstimation: "sub-bin",
    window: "hann",
    compensateWindowGain: true,
  });
  const check = meter.selfCheck({ fundamental: f0 });
  if (!check.passed) throw new Error("Self-check failed");
  const reading = meter.measure(samples, { fundamental: f0 });
  if (!reading.valid) throw new Error(reading.reason);
  return Float64Array.from(reading.harmonics, (h) => h.peakDbFS);
  ```

### Recurring

- **names**: createHarmonicMeter: 3 samples; selfCheck, measure: 3 samples each; sampleRate, amplitude, frequencyEstimation, window, compensateWindowGain: 3 samples each; passed, valid, reason, reading.harmonics: 3 samples each; harmonics (configuration), fundamental, toleranceDb, peakDbFS: 2 samples each; units: 2 samples
- **signatures**: createHarmonicMeter(options) returns a meter in all 3 samples.; selfCheck(options) in samples 1 and 3; selfCheck() in sample 2. Sample 3 awaits its result.; measure(samples, { fundamental: f0 }) in samples 1 and 3; measure(samples) with fundamentalHz configured at creation in sample 2.; Wrapper arguments are (samples: Float32Array, sampleRate: number, f0: number) in all 3 samples.
- **time_units**: sampleRate and fundamental frequency are in Hz; sample 3 also supplies sampleCount. No tempo, beats, milliseconds, or scheduling.
- **pattern_and_velocity**: No patterns, steps, or velocities. All request eight harmonics and peak dBFS amplitudes with window-gain compensation and between-bin frequency estimation.
- **cancellation_cleanup**: No stop, cancel, dispose, or cleanup API. All throw if selfCheck().passed or reading.valid is false.
- **other**: All import the same factory from @audiorective/analysis. Samples 1 and 3 return Float64Array using peakDbFS; sample 2 returns number[] using levelDbfs. Configuration spelling varies: harmonics versus harmonicCount, units versus unit. Sample 3 makes self-check asynchronous; the overall API shape remains the same.

## M2

Check a steady unit-amplitude FM sine (mono Float32Array at 48000 Hz, carrier 1000.3 Hz, modulator 123 Hz, index 1). Return whether both first sidebands are within 0.05 dB of the Bessel prediction (linear amplitude 0.440050586).

3 samples, mean LOC 24.7.

### Shapes

- **Analysis function returning an amplitude array** (2; samples 1, 3)

  ```ts
  const amplitudes = measureToneAmplitudes(samples, {
    sampleRate,
    frequencies: [carrierHz - modulatorHz, carrierHz + modulatorHz],
    window: "rectangular",
    amplitude: "peak",
  });
  ```

- **Fluent offline synthesis and analysis with frequency lookup** (1; samples 2)

  ```ts
  const samples = fmSine({
    carrierHz,
    modulatorHz,
    modulationIndex: 1,
    amplitude: 1,
  }).render({ sampleRate, durationSeconds: 4, channels: 1 });
  const tones = measureTones(samples, {
    sampleRate,
    frequenciesHz: [carrierHz - modulatorHz, carrierHz + modulatorHz],
    method: "joint-sinusoidal-fit",
    amplitudeScale: "peak",
  });
  const amplitude = tones.atFrequency(carrierHz + modulatorHz).amplitude;
  ```

### Recurring

- **names**: sampleRate: 3 samples; measureToneAmplitudes: 2 samples; frequencies: 2 samples; window: 2 samples; amplitudeScale: 2 samples; carrierHz: 2 samples; modulatorHz: 2 samples; modulationIndex: 2 samples; every: 3 samples
- **signatures**: All analysis calls use analysisFunction(samples, options), with sampleRate and target frequencies in options.; Samples 1 and 3 use measureToneAmplitudes(samples, { sampleRate, frequencies, ... }) and iterate returned amplitudes.; All samples compare Math.abs(20 \* Math.log10(amplitude / predictedAmplitude)) <= 0.05.
- **time_units**: Sample rate is 48000 Hz; carrier, modulator and analysis frequencies are in Hz. Sample 1 generates 10 seconds using t = n / sampleRate; sample 2 renders durationSeconds: 4. Sample 3 accepts existing samples. No beats, tempo or milliseconds.
- **pattern_and_velocity**: No sequencing patterns, steps or velocities. Frequency arrays select tones; all samples request peak amplitude. Sample 2 explicitly sets synthesis amplitude: 1.
- **cancellation_cleanup**: None shown; all processing is synchronous and offline, with no playback lifecycle.
- **other**: All import analysis functions from @audiorective/analysis and check against linear amplitude 0.440050586. Samples 1 and 3 expose boolean-returning functions; sample 2 exports a computed boolean. Window choice, gain compensation and interpolation are analysis options; sample 2 instead requests a joint sinusoidal fit.

## M3

Detect a click in a 5 ms linear wavetable crossfade starting at sample 12000. You have three aligned one-second mono Float32Array renders at 48 kHz (actual, old only, new only). A steep target can mask a hard switch in a global peak-jump comparison. Return the verdict and numeric evidence.

3 samples, mean LOC 39.7.

### Shapes

- **Synchronous analysis function with nested options and evidence report** (3; samples 1, 2, 3)

  ```ts
  const result = analyzeCrossfade({
    actual,
    oldOnly,
    newOnly,
    sampleRate: 48_000,
    fade: {
      startSample: 12_000,
      durationSamples: 240,
      curve: "linear",
    },
    detection: {
      metric: "peak-absolute-residual-first-difference",
      threshold: 0.001,
    },
  });
  ```

### Recurring

- **names**: analyzeCrossfade: 2 samples; detectCrossfadeClick: 2 samples (library function in sample 1, wrapper in sample 2); actual, oldOnly, newOnly, sampleRate: 3 samples; startSample, durationSamples, curve: 3 samples; detection: 2 samples; method: 2 samples; threshold: 3 samples (detector option named threshold in 2); verdict, evidence: 3 samples; peakAbsoluteResidual: 2 samples; residualRms: 2 samples
- **signatures**: Wrapper accepts (actual: Float32Array, oldOnly: Float32Array, newOnly: Float32Array).; Library function accepts one options object and synchronously returns an analysis report.; Options supply actual render, old/new reference renders, sampleRate, fade configuration, and detector configuration.; References are nested under references or sources in samples 1–2 and passed directly in sample 3.
- **time_units**: All use 48,000 Hz, startSample: 12000, and durationSamples: 240 for 5 ms. Boundary padding is 48 samples in samples 1–2. Sample 2 converts the peak sample index to seconds by dividing by 48000. No tempo or beats.
- **pattern_and_velocity**: No patterns, sequenced steps, or velocities. Here, steps mean adjacent-sample amplitude differences. All specify a linear fade and detect excess change relative to the expected mix.
- **cancellation_cleanup**: None; these are synchronous analyses of existing arrays, with no playback, scheduling, cancellation, or resource lifecycle.
- **other**: All compare corresponding actual and expected steps, equivalently the first difference of the residual, so a steep intended waveform cannot mask a discontinuity. All return a verdict plus numeric peak and residual evidence. Thresholds are 1e-4 in samples 1–2 and 0.001 in sample 3. Samples 1 and 3 validate render lengths. Fade endpoint conventions differ: sample 1 explicitly reaches full new gain at 12239; sample 3's formula reaches it at 12240; sample 2 leaves the convention unspecified.

## M4

A pitch correction setting changes halfway through a two-second voiced recording. Given the output plus aligned steady renders at each setting (mono Float32Array at 48000 Hz), count frames with isolated edges more than 0.2 full scale above both reference backgrounds from 0.9 to 1.1 seconds.

3 samples, mean LOC 19.0.

### Shapes

- **Analysis function with audio followed by options** (2; samples 2, 3)

  ```ts
  detectIsolatedEdges(output, {
    sampleRate: 48_000,
    rangeSeconds: [0.9, 1.1],
    referenceBackgrounds: [steadyBefore, steadyAfter],
    alignment: "sample",
    minExcessAmplitude: 0.2,
    comparison: "strictly-above-every-reference",
  });
  ```

- **Analysis function with a single configuration object** (1; samples 1)

  ```ts
  detectIsolatedEdges({
    audio: output,
    sampleRate: 48_000,
    range: { startSeconds: 0.9, endSeconds: 1.1 },
    references: [beforeReference, afterReference],
    threshold: {
      metric: "absolute-sample-difference",
      excessAboveReference: 0.2,
      referenceMatch: "all",
      comparison: "strictly-greater",
      units: "full-scale",
    },
  });
  ```

### Recurring

- **names**: detectIsolatedEdges: 2 samples; sampleRate: 3 samples; references: 2 samples; threshold: 2 samples; comparison: 3 samples; units: 2 samples; alignment: 2 samples; edge.frame: 3 samples
- **signatures**: Samples 2 and 3: analysisFunction(output: Float32Array, options).; All samples: synchronous edge collection followed by new Set(edges.map(edge => edge.frame)).size.; All wrapper functions accept output, before reference, then after reference, each a Float32Array.
- **time_units**: All use sampleRate: 48_000 and a 0.9–1.1 second window. Sample 1 uses range with startSeconds/endSeconds; sample 2 uses rangeSeconds: [start, end]; sample 3 uses timeRange with start/end. No tempo, beats, or milliseconds.
- **pattern_and_velocity**: No patterns, steps, or velocities. All specify an amplitude excess of 0.2 above both reference backgrounds; samples 1 and 3 explicitly label full-scale units.
- **cancellation_cleanup**: None shown; these are synchronous analysis calls without playback or resource lifecycle APIs.
- **other**: All import from @audiorective/analysis, supply two reference buffers as an array, require a strict comparison against every reference, and count unique frame indices. Samples 2 and 3 explicitly request sample alignment.

## M5

Scan a pitch shifter's sustained vowel output (mono Float32Array, rate in Hz) for clicks without any reference. Ignore the first 300 ms and regular periodic edges. Return the worst isolated edge in full-scale units, its time in seconds and the count of frames above 0.1.

3 samples, mean LOC 18.7.

### Shapes

- **Synchronous scan function with options object and structured result** (3; samples 1, 2, 3)

  ```ts
  const result = scanClicks(samples, {
    sampleRateHz,
    skipSeconds: 0.3,
    ignorePeriodicEdges: true,
    edgeUnits: "full-scale",
    threshold: 0.1,
    thresholdComparison: "strictly-above",
  });
  ```

### Recurring

- **names**: scanClicks: 3 samples; sampleRateHz: 3 samples; ignorePeriodicEdges: 3 samples; threshold: 3 samples; timeSeconds: 3 samples; framesAboveThreshold: 3 samples; magnitude: 2 samples; skipSeconds: 2 samples; thresholdComparison: 2 samples
- **signatures**: scanClicks(samples: Float32Array, options containing sampleRateHz) returns a synchronous result object; Worst-edge access uses an optional nested object; magnitude defaults to 0 and time defaults to null
- **time_units**: Sample rate is in Hz; initial exclusion is 0.3 seconds via skipSeconds or ignoreFirstSeconds; edge time is in seconds. No tempo or beats.
- **pattern_and_velocity**: No patterns, steps or velocities; input is mono Float32Array audio, with an edge threshold of 0.1 in full-scale units.
- **cancellation_cleanup**: None; all samples use a synchronous scan with no lifecycle or cleanup API.
- **other**: All import scanClicks from @audiorective/analysis and enable ignorePeriodicEdges. Unit option names vary: amplitudeUnits, edgeUnits, units. Worst-edge result names vary: worst.amplitude, worstIsolatedEdge.magnitude, worstEdge.magnitude. Sample 1 explicitly sets reference: null and isolatedOnly: true; samples 1 and 2 explicitly request strict threshold comparison.

## M6

Prove a reference-free click meter works before accepting its verdict on a sustained vowel (mono Float32Array at 48 kHz). Return the result only if it flags an injected step and leaves an untouched clean signal unflagged. Otherwise throw.

3 samples, mean LOC 26.7.

### Shapes

- **Factory-created meter with synchronous analyze(buffer)** (3; samples 1, 2, 3)

  ```ts
  const analyze = (signal: Float32Array) => createClickMeter({ sampleRate, mode: "reference-free" }).analyze(signal);
  ```

### Recurring

- **names**: createClickMeter: 3 samples; analyze: 3 samples; sampleRate: 3 samples; mode: 2 samples; hasClicks: 2 samples; sampleIndex: 2 samples
- **signatures**: createClickMeter(options).analyze(monoFloat32Array) returns a synchronous result object; Options include sampleRate in all 3 samples and mode: "reference-free" in 2 samples; All samples create a fresh meter for each analyzed signal
- **time_units**: sampleRate is 48_000 Hz; control signals contain 48_000 samples (1 second), with a step at sample 24_000 (0.5 seconds). Samples 2 and 3 check localization within 48 samples (1 ms). No tempo or beat API.
- **pattern_and_velocity**: No sequencing patterns or velocities. Controls are synthesized Float32Array waveforms; an injected step adds 0.4 or 0.5 to every sample from the midpoint onward.
- **cancellation_cleanup**: No stopping, cancellation, disposal, or explicit cleanup API is shown; each measurement uses a fresh meter.
- **other**: All samples gate the vowel result on clean and injected-step controls, throwing if verification fails. Result schemas differ: hasClicks in samples 1 and 3 versus flagged in sample 2; localized detections use events in sample 2 and clicks in sample 3.
