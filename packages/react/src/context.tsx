import { createContext, useContext, useEffect, type ReactNode } from "react";
import { type AudioEngine } from "@audiorective/core";

/**
 * Creates a typed `EngineProvider` and `useEngine` hook for an engine built by `createEngine`; `T` is any `{ core: AudioEngine }`.
 * Works with React 18 and 19.
 *
 * `EngineProvider` renders its children at once, which is safe because `createEngine` builds every processor at construction.
 * Read `engine.core.state` with `useValue` to show whether audio is running. Its `autoStart` prop (default `true`) calls
 * `engine.core.autoStart(document)`, so the first click, key press or touch resumes the context, and it re-arms when the context
 * suspends again. `useEngine` throws `useEngine must be used within an EngineProvider` outside the provider.
 */
export function createEngineContext<T extends { core: AudioEngine }>(engine: T) {
  const Context = createContext<T | null>(null);

  function AutoStartListener() {
    useEffect(() => engine.core.autoStart(document), []);
    return null;
  }

  function EngineProvider({ autoStart = true, children }: { autoStart?: boolean; children: ReactNode }) {
    return (
      <Context.Provider value={engine}>
        {autoStart && <AutoStartListener />}
        {children}
      </Context.Provider>
    );
  }

  function useEngine(): T {
    const ctx = useContext(Context);
    if (!ctx) {
      throw new Error("useEngine must be used within an EngineProvider");
    }
    return ctx;
  }

  return { EngineProvider, useEngine };
}
