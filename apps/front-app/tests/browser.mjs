import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { preview } from "vite";
import { z } from "zod";

const { values } = parseArgs({
  options: {
    serve: { type: "boolean" },
    width: { type: "string" },
    screenshot: { type: "boolean" },
    trace: { type: "boolean" },
  },
});
if (values.serve) {
  assert.equal(Object.keys(values).length, 1, "Use --serve alone");
}
const widths = [390, 1440].filter(
  (width) => values.width === undefined || values.width === String(width),
);
assert.ok(widths.length, "--width must be 390 or 1440");
const origin = "http://127.0.0.1:4174";
const health = "/api/v1/health";

// Minimal Linux hosts can provide libraries and fonts through the Playwright CLI.
const config = join(homedir(), ".playwright", "cli.config.json");
const launchEnv = z.object({
  LD_LIBRARY_PATH: z.string().optional(),
  FONTCONFIG_FILE: z.string().optional(),
});
const settings = z.object({
  browser: z
    .object({
      launchOptions: z.object({ env: launchEnv.optional() }).optional(),
    })
    .optional(),
});
const env = existsSync(config)
  ? settings.parse(JSON.parse(readFileSync(config, "utf8"))).browser
      ?.launchOptions?.env
  : undefined;

const server = await preview({
  configFile: false,
  envDir: false,
  build: { outDir: ".cloudflare/output/v1/workers/default/assets" },
  preview: { host: "127.0.0.1", port: 4174, strictPort: true },
  plugins: [
    {
      name: "local-health-fixture",
      configurePreviewServer({ middlewares }) {
        middlewares.use(health, (_req, res) => {
          res.setHeader("Content-Type", "application/json");
          res.setHeader("X-Request-Id", crypto.randomUUID());
          res.end(JSON.stringify({ status: "ok", version: "0.0.0" }));
        });
      },
    },
  ],
});

/** @param {import("playwright").Page} page */
async function checkHome(page) {
  await page.goto(origin);
  await page.getByRole("heading", { level: 1 }).waitFor();
  const status = page.getByRole("status").filter({ hasText: "200 ok" });
  await status.waitFor();
  const [response] = await Promise.all([
    page.waitForResponse(origin + health),
    page.getByRole("button", { name: "Run again" }).click(),
  ]);
  assert.equal(response.status(), 200);
  // The previous success stays visible until React renders this response.
  const requestId = await response.headerValue("x-request-id");
  assert.ok(requestId);
  await status.getByText(requestId, { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    page.viewportSize()?.width,
  );
  assert.deepEqual(await page.pageErrors(), []);
}

if (values.serve) {
  server.printUrls();
} else {
  try {
    await using browser = await chromium.launch({
      env: { HOME: homedir(), ...env },
    });
    await Promise.all(
      widths.map(async (width) => {
        await using page = await browser.newPage({
          serviceWorkers: "block",
          viewport: { width, height: 900 },
        });
        page.setDefaultTimeout(5000);
        const context = page.context();
        await context.route(
          (url) => url.origin !== origin,
          (route) => route.abort("blockedbyclient"),
        );
        const path = `playwright-report/home-${width}`;
        if (values.trace) {
          await context.tracing.start({ snapshots: true, screenshots: true });
        }
        let failed = false;
        try {
          await checkHome(page);
        } catch (error) {
          failed = true;
          process.exitCode = 1;
          console.error(`FAIL ${width}px`, error);
        }
        if (values.trace) {
          await context.tracing.stop({ path: `${path}.zip` });
          console.log(`${path}.zip`);
        }
        if (failed || values.screenshot) {
          await page.screenshot({ path: `${path}.png`, fullPage: true });
          console.log(`${path}.png`);
        }
        if (!failed) {
          console.log(`PASS Chromium ${browser.version()} ${width}px`);
        }
      }),
    );
  } finally {
    await server.close();
  }
}
