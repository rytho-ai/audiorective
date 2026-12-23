import { shell } from "./zh/shell";
import { names } from "./zh/names";
import { templates } from "./zh/templates";
import { agent } from "./zh/agent";
import { app } from "./zh/app";
import { edits } from "./zh/edits";
import { files } from "./zh/files";
import { menus } from "./zh/menus";
import { status } from "./zh/status";
import { tour } from "./zh/tour";

/** Every Traditional Chinese message: the source of truth for the ids (zh/<area>.ts); en/<area>.ts must cover the same ones. */
export const zh = {
  ...shell,
  ...names,
  ...templates,
  ...agent,
  ...app,
  ...edits,
  ...files,
  ...menus,
  ...status,
  ...tour,
};
