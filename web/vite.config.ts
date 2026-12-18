import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The domain modules (ui-domain.mjs, safety-domain.mjs) live at the repo root
// and are shared with the existing tests, so allow Vite to serve from there.
export default defineConfig({
  plugins: [react()],
  server: { host: "localhost", port: 3001, strictPort: true, fs: { allow: [".."] } }
});
