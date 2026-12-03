import type { Messages } from "../types";
import type { dock as zh } from "../zh/dock";

/** English messages: dock resize handle. */
export const dock: Messages<typeof zh> = {
  "dock.resize": "Resize the lower panel",
  "dock.resize.tip": "Drag, or press Up / Down; Home resets, End makes it tallest",
  "dock.resize.value": "{px} px",
};
