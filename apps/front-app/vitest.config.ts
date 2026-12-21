import { defineNodeConfig, resolvePackageRoot } from "@repo/vitest-config";
import react from "@vitejs/plugin-react";
import { availableParallelism } from "node:os";

const root = resolvePackageRoot(import.meta.dirname);

export default defineNodeConfig({
  plugins: [react()],
  root,
  test: {
    maxWorkers: Math.min(2, availableParallelism()),
    dir: root,
    setupFiles: ["./vitest.setup.ts"],
  },
});
