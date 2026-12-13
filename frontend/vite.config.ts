import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// During development the API runs on :8000 (grounded-agent serve).
export default defineConfig({
  plugins: [react()],
  // Recharts and d3 make one large bundle; that is fine for a local dashboard.
  build: { chunkSizeWarningLimit: 1000 },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8000", ws: true },
    },
  },
});
