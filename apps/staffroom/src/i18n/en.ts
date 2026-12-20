import { shell } from "./en/shell";
import { names } from "./en/names";
import { templates } from "./en/templates";
import { agent } from "./en/agent";
import { app } from "./en/app";
import { edits } from "./en/edits";
import { files } from "./en/files";
import { menus } from "./en/menus";
import { status } from "./en/status";
import { tour } from "./en/tour";
import type { zh } from "./zh";
import type { Message } from "./types";

/** Every English message; the type forces it to cover every id of the zh catalogue. */
export const en: Record<keyof typeof zh, Message> = {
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
