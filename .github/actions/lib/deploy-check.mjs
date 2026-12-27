import { execFileSync } from "node:child_process";
import { cpSync, mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Even with --prebuilt, cf 1.3 loads .env and .env.production from its working directory.
using isolated = process.env["SKIP_ENV_FILES"]
  ? mkdtempDisposableSync(join(tmpdir(), "cf-deploy-check-"))
  : undefined;

if (isolated) {
  for (const file of ["cloudflare.config.ts", ".cloudflare/output"]) {
    cpSync(file, join(isolated.path, file), {
      recursive: true,
      verbatimSymlinks: true,
    });
  }
}

execFileSync(
  "cf",
  ["deploy", "--prebuilt", "--mode", "production", "--dry-run"],
  {
    cwd: isolated?.path ?? process.cwd(),
    stdio: "inherit",
  },
);
