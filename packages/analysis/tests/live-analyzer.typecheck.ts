import { LiveAnalyzer } from "../src/live";

// Compile-time contract (checked by `pnpm typecheck`): a buffer from a create method, and a field or parameter declared with the plain
// `Float32Array` / `Uint8Array` type (which TypeScript 5.9 reads as `<ArrayBufferLike>`), both go to every read method.
class Meter {
  private samples: Float32Array;
  private db: Float32Array;
  private bytes: Uint8Array;
  constructor(private readonly analyzer: LiveAnalyzer) {
    this.samples = analyzer.createFloatWaveformBuffer();
    this.db = analyzer.createFloatFrequencyBuffer();
    this.bytes = analyzer.createFrequencyBuffer();
  }
  poll(): void {
    this.analyzer.readFloatWaveform(this.samples);
    this.analyzer.readFrequenciesDb(this.db);
    this.analyzer.readFrequencies(this.bytes);
    this.analyzer.readWaveform(this.bytes);
  }
}

export function readAll(analyzer: LiveAnalyzer, loose: Float32Array): Meter {
  const buffer = analyzer.createFloatWaveformBuffer();
  analyzer.readFloatWaveform(buffer);
  analyzer.readFloatWaveform(loose);
  return new Meter(analyzer);
}
