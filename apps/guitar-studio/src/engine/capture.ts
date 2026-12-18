import { AudioRecorder } from "@audiorective/recorder";
import type { LiveEngine } from "./live";

export interface Take {
  y: Float32Array;
  sampleRate: number;
}

/** Records the rig's real output (post cab, before the speakers) for `seconds`. */
export async function recordOutput(e: LiveEngine, seconds: number): Promise<Take> {
  const recorder = new AudioRecorder(e.context, { channels: 1 });
  try {
    e.rig.cab.connect(recorder);
    const t = await recorder.record({ length: seconds });
    return { y: t.channels[0]!, sampleRate: t.sampleRate };
  } finally {
    recorder.dispose();
  }
}
