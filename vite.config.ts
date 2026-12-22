import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// `base: "./"` keeps asset URLs relative so the built `dist/` works from any
// GitHub Pages project path (e.g. https://<user>.github.io/urbanTransect/).
export default defineConfig({
  plugins: [react()],
  base: "./",
  // Expose the reference-style LANDSAT_LEVEL_2_* env vars to the client bundle.
  // The proxy URL is public; never put secrets in any exposed variable.
  envPrefix: ["VITE_", "LANDSAT_LEVEL_2_"],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
