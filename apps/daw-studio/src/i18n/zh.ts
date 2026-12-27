import { app } from "./zh/app";
import { settings } from "./zh/settings";
import { devices } from "./zh/devices";
import { session } from "./zh/session";
import { mixer } from "./zh/mixer";
import { arrange } from "./zh/arrange";
import { wave } from "./zh/wave";
import { editors } from "./zh/editors";
import { record } from "./zh/record";
import { transport } from "./zh/transport";
import { assistant } from "./zh/assistant";
import { share } from "./zh/share";
import { pads } from "./zh/pads";
import { activity } from "./zh/activity";
import { dock } from "./zh/dock";
import { comments } from "./zh/comments";
import { plugins } from "./zh/plugins";

/** Every Traditional Chinese message, keyed by stable id. */
export const zh = {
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
} as const;
