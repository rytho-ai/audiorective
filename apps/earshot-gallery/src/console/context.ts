import { createEngineContext } from "@audiorective/react";
import { getEngine } from "../engine";

/** The engine is a page-lifetime singleton, so the context is made at module scope as the react docs say. */
export const { EngineProvider, useEngine } = createEngineContext(getEngine());
