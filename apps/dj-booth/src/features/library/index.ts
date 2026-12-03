// features/library: the library as a stored thing (P1c). The controller keeps tracks, analyses, crates, edits, grid fixes and hot cues in
// IndexedDB and runs the analysis queue; the Library route manages them; the Console pane (features/console/library.ts) shows the same
// list. This file wires it in: the loader, the importer, the analysis cache, the route, the folder-drop handler and the commands.
import type { Feature } from "../../core/features";
import { lib, queueAnalysisOfAll, setLibraryController } from "./api";
import { LibraryController } from "./controller";
import { installFolderDrop } from "./folders";
import { mountLibraryRoute } from "./route";
import { strings } from "./strings";

export const feature: Feature = {
  strings,
  routes: [{ id: "library", label: "route.library", order: 10, mount: (root, app) => mountLibraryRoute(root, app) }],
  commands: (app) => [
    {
      id: "library.analyseAll",
      group: "browser",
      label: "cmd.library.analyseAll",
      run: () => {
        const n = queueAnalysisOfAll();
        app.notify(n ? "lib.notice.analyseAll" : "lib.notice.allAnalysed", { n }, "info");
      },
      state: () => ({ queue: app.queue.value, analysed: lib().analysisCount(), tracks: app.library.value.length }),
    },
  ],
  install(app) {
    const controller = new LibraryController(app);
    setLibraryController(controller);
    app.libraryLoader = () => controller.load();
    app.importer = (files) => controller.importFiles(files);
    app.beats.cache = controller.cache;
    // hooks the Settings → Library tab (P1e) reads off the app; the same functions are exported from ./api
    Object.assign(app, {
      restoreDemoTracks: () => controller.restoreDemos(),
      clearLibraryAndRestoreDemo: () => controller.resetToDemo(),
      libraryStorage: () => controller.storage(),
    });
    const undoDrop = installFolderDrop(app, controller);
    return () => {
      undoDrop();
      setLibraryController(null);
    };
  },
};
