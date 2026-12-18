import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The domain modules (ui-domain.mjs, safety-domain.mjs) live at the repo root
// and are shared with the existing tests, so allow Vite to serve from there.
// VITE_BASE_PATH is set by the GitHub Pages workflow (e.g. "/Alano/").
export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? "/",
  plugins: [react()],
  server: { host: "localhost", port: 3001, strictPort: true, fs: { allow: [".."] } }
});
