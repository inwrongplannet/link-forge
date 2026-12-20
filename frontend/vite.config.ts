import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The FastAPI app serves the build under /app, so every asset URL must start there.
// In dev, API calls are proxied to the Docker Compose stack (port 8080).
export default defineConfig({
  base: "/app/",
  plugins: [react()],
  server: {
    proxy: { "/api": "http://localhost:8080" },
  },
});
