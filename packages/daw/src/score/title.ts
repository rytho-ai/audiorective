/** The piece's title: the Project's own title, changed in one undo step. */
import { defineOperation, type Project } from "../project";
import type { ScoreOperationOptions } from "./options";

/** What `score.setTitle` takes. */
export type SetTitleArgs = {
  /** The title of the piece; leading and trailing space is dropped. */
  title: string;
};

/** The title the piece has. */
export const readTitle = (project: Project): string => project.title;

/** Set the piece's title. Call inside `project.edit` or an operation. Throws a RangeError, with an example, for a title that is empty or not text. */
export function setTitle(project: Project, args: SetTitleArgs): { title: string } {
  const title =
    typeof args.title === "string"
      ? [...args.title]
          .filter((c) => c.charCodeAt(0) >= 32 || c === "\t")
          .join("")
          .trim()
      : "";
  if (!title) throw new RangeError('The title must be some text; example: { "title": "Lantern at the Window" }.');
  if (title !== project.title) project.setTitle(title);
  return { title };
}

/** The operation agents call (MCP `run_operation` or `project.operations.call`) to set the title. One Undo step under the caller's author. */
export function setTitleOperation(options: ScoreOperationOptions = {}) {
  return defineOperation<SetTitleArgs, { title: string }>({
    name: "score.setTitle",
    description: 'Set the title of the piece: { "title": "Lantern at the Window" }. It shows above the score and is written to MusicXML.',
    label: options.label ?? "Title",
    example: { title: "Lantern at the Window" },
    input: { type: "object", properties: { title: { type: "string", description: "The title of the piece." } }, required: ["title"] },
    run: (project, args) => setTitle(project, args),
  });
}
