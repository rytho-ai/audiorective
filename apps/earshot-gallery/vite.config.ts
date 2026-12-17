import { defineConfig } from "vite";

// Vite 8's built-in oxc transform compiles .tsx; no React plugin needed.
export default defineConfig({
  resolve: { dedupe: ["react", "react-dom"] },
  oxc: { jsx: { runtime: "automatic" } },
});
