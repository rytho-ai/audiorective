import { useCallback } from "react";
import { useValue } from "@audiorective/react";
import { bindScene } from "./engine";
import { Console } from "./console/Console";
import { EngineProvider, useEngine } from "./console/context";
import { GalleryView, LeavePage, type Gallery } from "./shell";

/**
 * The app: the shell (src/shell/) draws, the engine (src/engine/) sounds, the console (src/console/) reads the engine.
 * Whether the console and the scene view are mounted is engine state (`engine.ui`), not React state.
 */
function Stage() {
  const { ui } = useEngine();
  const inGallery = useValue(ui.inGallery);

  // Runs once per GalleryView mount (twice under StrictMode, each with a fresh Gallery).
  const onReady = useCallback((g: Gallery) => {
    const binding = bindScene(g);
    return () => binding.dispose();
  }, []);

  if (!inGallery) return <LeavePage onEnter={() => (ui.inGallery.value = true)} />;
  return (
    <GalleryView onReady={onReady} onLeave={() => (ui.inGallery.value = false)}>
      <Console />
    </GalleryView>
  );
}

export function App() {
  return (
    <EngineProvider>
      <Stage />
    </EngineProvider>
  );
}
