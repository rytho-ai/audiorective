/** The marks Staffroom ships: articulations, slur and the guitar techniques. All go through `defineMark`. */
import { articulationMarks } from "./articulation";
import { createMarkRegistry, type MarkRegistry } from "./marks";
import { guitarMarks } from "./technique";

export const builtinMarks = [...guitarMarks, ...articulationMarks];

/** A registry of the built-in marks; `.with(...)` adds an app's own. */
export const builtinRegistry = (): MarkRegistry => createMarkRegistry(builtinMarks);
