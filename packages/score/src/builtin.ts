/** The marks Staffroom ships: articulations, slur, dynamics, lyrics, the guitar techniques and the pedal, fermata and tempo words. All go through `defineMark`. */
import { articulationMarks } from "./articulation";
import { dynamicsMarks } from "./dynamics";
import { createMarkRegistry, type MarkRegistry } from "./marks";
import { lyricMark } from "./lyrics";
import { performanceMarks } from "./performance";
import { guitarMarks } from "./technique";

export const builtinMarks = [...guitarMarks, ...articulationMarks, ...dynamicsMarks, lyricMark, ...performanceMarks];

/** A registry of the built-in marks; `.with(...)` adds an app's own. */
export const builtinRegistry = (): MarkRegistry => createMarkRegistry(builtinMarks);
