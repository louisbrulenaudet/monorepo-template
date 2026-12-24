import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { preview } from "vite";
import { z } from "zod";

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
        middlewares.use("/api/v1/health", (_req, res) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ status: "ok", version: "0.0.0" }));
        });
      },
    },
  ],
});

if (process.argv.includes("--serve")) {
  server.printUrls();
} else {
  try {
    await using browser = await chromium.launch({
      env: env ? { HOME: homedir(), ...env } : undefined,
    });
    await Promise.all(
      [390, 1440].map(async (width) => {
        const errors = [];
        await using page = await browser.newPage({
          viewport: { width, height: 900 },
        });
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto("http://127.0.0.1:4174/");
        await page.getByRole("heading", { level: 1 }).waitFor();
        const status = page.getByRole("status").filter({ hasText: "200 ok" });
        await status.waitFor();
        const next = page.waitForResponse("**/api/v1/health");
        await page.getByRole("button", { name: "Run again" }).click();
        assert.equal((await next).status(), 200);
        await status.waitFor();
        assert.equal(
          await page.evaluate(() => document.documentElement.scrollWidth),
          width,
        );
        await page.screenshot({
          path: `playwright-report/home-${width}.png`,
          fullPage: true,
        });
        assert.deepEqual(errors, []);
      }),
    );
    console.log("Chromium", browser.version(), "mobile and desktop passed");
  } finally {
    await server.close();
  }
}
