import { defineConfig } from "vitest/config";

// Tests des fonctions du template : pnpm test (dossier tests/ + tests propres à un module, dans son dossier)
export default defineConfig({ test: { include: ["tests/**/*.test.ts", "src/modules/**/*.test.ts"] } });
