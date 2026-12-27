import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "vite";

const gateway = await createServer({ mode: "test" });
try {
  await gateway.listen();
  const browser = spawn(
    "pnpm",
    ["--filter=front-app", "run", "browser:check", "--gateway"],
    { cwd: "../..", stdio: "inherit" },
  );
  await once(browser, "exit");
  process.exitCode = browser.exitCode ?? 1;
} finally {
  await gateway.close();
}
