import { app } from "./en/app";
import { settings } from "./en/settings";
import { devices } from "./en/devices";
import { session } from "./en/session";
import { mixer } from "./en/mixer";
import { arrange } from "./en/arrange";
import { wave } from "./en/wave";
import { editors } from "./en/editors";
import { record } from "./en/record";
import { transport } from "./en/transport";
import { assistant } from "./en/assistant";
import { share } from "./en/share";
import { pads } from "./en/pads";
import { activity } from "./en/activity";
import { dock } from "./en/dock";
import { comments } from "./en/comments";
import { plugins } from "./en/plugins";
import type { zh } from "./zh";
import type { Message } from "./types";

/** Every English message; the type forces it to cover every id of the zh catalogue. */
export const en: Record<keyof typeof zh, Message> = {
  ...app,
  ...settings,
  ...devices,
  ...session,
  ...mixer,
  ...arrange,
  ...wave,
  ...editors,
  ...record,
  ...transport,
  ...assistant,
  ...share,
  ...pads,
  ...activity,
  ...dock,
  ...comments,
  ...plugins,
};
