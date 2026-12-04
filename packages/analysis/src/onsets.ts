/**
 * `@audiorective/analysis/onsets`: where sounds start (transients). Results are `OnsetsResult`. The catalog is empty until a built-in onset
 * analyzer ships; write your own with `defineAnalyzer("onsets", ...)` from the root, or serve one with `httpAnalyzer("onsets", ...)`.
 */
import type { AnalyzerInfo } from "./index";
import { BUILTIN } from "./catalog";

/** The built-in onset analyzers (the same list as `catalog("onsets")` without your own). Empty for now. */
export const onsetsCatalog: readonly AnalyzerInfo[] = BUILTIN.onsets;
