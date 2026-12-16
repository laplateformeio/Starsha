import { defineConfig } from "vitest/config";

// Tests des fonctions du template : pnpm test
export default defineConfig({ test: { include: ["tests/**/*.test.ts"] } });
