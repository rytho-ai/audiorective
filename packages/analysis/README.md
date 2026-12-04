# @audiorective/analysis

Audio analysis in Audiorective: the realtime `LiveAnalyzer` tap (spectrum and waveform of audio that is playing) and one socket for offline analysis: an `Analyzer` turns `PCMData` into onset times, a beat grid, loudness or a musical key, `normalizeAnalysis` checks every result, and `httpAnalyzer` and `staticAnalyzer` are the ready plugs. The root holds the plain `measureLoudness` and `keyAnalyzer` (no model); for the rest bring a wasm or ONNX library, or a backend that follows the HTTP contract. Depends only on `@audiorective/core`. See the [analysis documentation](../../docs/analysis.md).

The `@audiorective/analysis/beat-this` entry adds `beatThisAnalyzer`, the Beat This! beat tracker on a caller-provided `onnxruntime-web` (the model, `small0` or `final0`, downloads from a pinned Hugging Face revision and is verified by SHA-256; your own file needs `modelUrl` and `modelSha256`).

The `@audiorective/analysis/skey` entry adds `skeyAnalyzer`, the S-KEY musical key estimator (a 328 KB model) on a caller-provided `onnxruntime-web`, with the same pinned, verified download. Both entries run OpenMIRLab's JavaScript inference code, vendored unmodified (`src/vendor/openmirlab/*/PROVENANCE.md`).
