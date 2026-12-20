/** A Staffroom score and its operations, set up the way `src/app/model.ts` does it, without a page. Shared by the node tests and the e2e harness page. */
import { appRegistry } from "../../src/app-marks";
import {
  exportMusicXmlOperation,
  midiClipsOf,
  proposeKeyAndMeterOperation,
  readOperation,
  setKeyOperation,
  setMeasureCountOperation,
  setMarkOperation,
  setRepeatOperation,
  setSpellingOperation,
  setVoiceOperation,
  setTempoOperation,
  setTimeSignatureOperation,
  setTitleOperation,
  syncScore,
  writeDrumPatternOperation,
  writeRangeOperation,
} from "@audiorective/daw/score";
import { notationMetadata, setNotationOperation } from "../../src/notation";
import { createScore } from "../../src/templates";

export function scoreApp(templateId = "demo") {
  const { project } = createScore(templateId);
  const registry = appRegistry();
  const env = () => ({ registry, beatsPerSecond: project.tempoMap.initialBpm / 60 });
  project.operations.register(setMarkOperation(midiClipsOf, env));
  project.operations.register(setRepeatOperation());
  project.operations.register(setTempoOperation(env));
  project.operations.register(readOperation(env));
  project.operations.register(writeRangeOperation(env));
  project.operations.register(writeDrumPatternOperation(env));
  project.operations.register(setTimeSignatureOperation());
  project.operations.register(setKeyOperation());
  project.operations.register(setMeasureCountOperation());
  project.operations.register(setSpellingOperation());
  project.operations.register(setVoiceOperation());
  project.operations.register(setNotationOperation());
  project.operations.register(setTitleOperation());
  project.operations.register(proposeKeyAndMeterOperation());
  project.operations.register(exportMusicXmlOperation({ metadata: notationMetadata }));
  syncScore(project, env());
  project.clearHistory();
  return { project, env };
}
