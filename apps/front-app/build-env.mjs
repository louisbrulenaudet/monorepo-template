import { hash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

// Turbo must not open local env files when Vite skips them.
let fingerprint = "disabled";
if (!process.env["SKIP_ENV_FILES"]) {
  const { loadEnv } = await import("vite");
  const values = loadEnv("production", import.meta.dirname, "VITE_");
  fingerprint = hash("sha256", JSON.stringify(values));
}

mkdirSync(".cache", { recursive: true });
writeFileSync(".cache/vite-build-env", fingerprint);
