import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@(?=\/)/, replacement: path("./src") },
      // The marker throws outside Next.js; tests run on the server side.
      { find: /^server-only$/, replacement: path("./node_modules/server-only/empty.js") },
    ],
  },
  test: { hookTimeout: 180_000, testTimeout: 30_000 },
});
