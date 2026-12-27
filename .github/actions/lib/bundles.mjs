import { execFileSync } from "node:child_process";
import { globSync, readFileSync, rmSync } from "node:fs";
import { gzipSync } from "node:zlib";

/**
 * @param {"worker-api" | "front-app"} app
 * @param {"bundle" | "assets"} folder
 * @param {string} dsn
 * @param {number} limit
 */
function measure(app, folder, dsn, limit) {
  const args = [
    "exec",
    "turbo",
    "run",
    "build",
    `--filter=${app}`,
    "--output-logs=errors-only",
  ];
  // Turbo restores files over the previous build. Stale chunks would count toward both budgets.
  const output = `apps/${app}/.cloudflare/output`;
  rmSync(output, { recursive: true, force: true });
  execFileSync("pnpm", args, {
    stdio: "inherit",
    env: {
      ...process.env,
      SKIP_ENV_FILES: "1",
      VITE_API_BASE_URL: "http://localhost:8700",
      VITE_SENTRY_DSN: dsn,
    },
  });
  const dir = `${output}/v1/workers/default/${folder}`;
  const files = globSync("**/*.js", { cwd: dir });
  if (!files.length) {
    throw new Error("Missing JavaScript in " + dir);
  }
  const bytes = files.reduce(
    (total, file) => total + gzipSync(readFileSync(dir + "/" + file)).length,
    0,
  );
  console.log(
    `${app} ${dsn ? "with Sentry" : ""} ${bytes} / ${limit} gzip bytes`,
  );
  if (bytes > limit) {
    process.exitCode = 1;
  }
  return bytes;
}

measure("worker-api", "bundle", "", 83_072);
const enabled = measure(
  "front-app",
  "assets",
  "https://abc@ingest.sentry.io/123",
  179_660,
);
const disabled = measure("front-app", "assets", "", 124_315);
console.log("Sentry gzip bytes", enabled - disabled);
if (enabled <= disabled) {
  throw new Error("Sentry build did not include the SDK");
}
