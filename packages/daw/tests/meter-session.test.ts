import { describe, expect, test } from "vitest";
import { Project, sessionFor } from "../src";

describe("a scene with no clip lasts one bar of the signature where it starts", () => {
  test("4/4, 3/4 and 6/8 regions", () => {
    const project = new Project({ bpm: 120, signature: [4, 4] });
    project.setTimeSignatureChanges([
      { beat: 8, numerator: 3, denominator: 4 },
      { beat: 17, numerator: 6, denominator: 8 },
    ]);
    const session = sessionFor(project);
    const scene = session.addScene();
    expect(session.sceneBeats(scene.id)).toBe(4);
    expect(session.sceneBeats(scene.id, { atBeat: 9 })).toBe(3);
    expect(session.sceneBeats(scene.id, { atBeat: 17 })).toBe(3);
    expect(session.sceneBeats(scene.id, { atBeat: 40 })).toBe(3);
    project.dispose();
  });
});
