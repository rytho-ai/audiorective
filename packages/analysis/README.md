# @audiorective/analysis

Audio analysis in Audiorective, organised by category in three layers.

- **Categories** (`/onsets`, `/beats`, `/key`, `/loudness`): a whole piece of audio in, one result out. Each category has one result shape, its socket; every source of it (a built-in, your own, an HTTP server, a precomputed result) is an `Analyzer` and returns that shape. Built in: `beatThisAnalyzer` and `fitBeatGrid` (`/beats`), `skeyAnalyzer` and `dspKeyAnalyzer` (`/key`), `loudnessAnalyzer` and `measureLoudness` (`/loudness`).
- **Live meters** (`/live`): `LiveAnalyzer` and `LiveLoudness` measure an `AudioNode` while it plays.
- **Parts** (`/dsp`): FFT, STFT, mel filters, windows, `preparePCM`, `fetchVerified`, `lazy` and `serialQueue`, the pieces analyzers are built from.

The root holds the socket: result types, `Analyzer` (the minimal socket) and `DescribedAnalyzer` (the one shape every analyzer has: the result, plus `info`, `native()`, `analyzeWithNative()` and `dispose()`), `normalizeAnalysis`, `httpAnalyzer`, `staticAnalyzer`, the errors, `catalog(kind)` (licence, commercial use, sample rate and download size of every analyzer; it downloads nothing), `createAnalyzer(id, options)` (a built-in analyzer by catalog id), and `defineAnalyzer` and `defineModelAnalyzer` for writing your own. Model-backed analyzers run in a caller-provided `onnxruntime-web` (an optional peer): importing the root, `/dsp`, `/loudness` or a catalog loads no model code. Models download from pinned Hugging Face revisions and are verified by SHA-256; they run OpenMIRLab's JavaScript inference code, vendored unmodified (`src/vendor/openmirlab/*/PROVENANCE.md`). Depends only on `@audiorective/core`. See the [analysis documentation](../../docs/analysis.md).
