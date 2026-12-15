import { useEffect, useRef, useState, type ReactNode } from "react";
import { createGallery } from "./gallery";
import { Hud } from "./Hud";
import type { Gallery, GalleryInternal } from "./types";
import "./shell.css";

export interface GalleryViewProps {
  /** Called once per mount with the gallery handle. The cleanup you return runs on unmount, before the gallery is disposed. */
  onReady?: (g: Gallery) => (() => void) | void;
  /** The HUD "Leave gallery" button. The app decides whether to unmount GalleryView. Without it the button is hidden. */
  onLeave?: () => void;
  /** Rendered in the bottom-right console slot. */
  children?: ReactNode;
}

export function GalleryView({ onReady, onLeave, children }: GalleryViewProps) {
  const stage = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const [gallery, setGallery] = useState<GalleryInternal | null>(null);

  useEffect(() => {
    const g = createGallery(stage.current!);
    setGallery(g);
    let cleanup: (() => void) | void;
    try {
      cleanup = ready.current?.(g);
    } catch (err) {
      g.dispose();
      throw err;
    }
    return () => {
      try {
        cleanup?.();
      } finally {
        g.dispose();
      }
    };
  }, []);

  return (
    <div className="sg-root">
      <div className="sg-stage" ref={stage} />
      <div className="sg-fx sg-fx-vignette" />
      <div className="sg-fx sg-fx-grain" />
      {gallery && (
        <Hud g={gallery} onLeave={onLeave}>
          {children}
        </Hud>
      )}
    </div>
  );
}
