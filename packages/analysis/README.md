# @audiorective/analysis

Audio analysis in Audiorective: the realtime `LiveAnalyzer` tap (spectrum and waveform of audio that is playing) and one socket for offline analysis: an `Analyzer` turns `PCMData` into onset times or a beat grid, `normalizeAnalysis` checks every result, and `httpAnalyzer` and `staticAnalyzer` are the ready plugs. It contains no analysis algorithm; bring a wasm or ONNX library, or a backend that follows the HTTP contract. Depends only on `@audiorective/core`. See the [analysis documentation](../../docs/analysis.md).

The `@audiorective/analysis/beat-this` entry adds `beatThisAnalyzer`, the Beat This! beat tracker on a caller-provided `onnxruntime-web` and model URL.
