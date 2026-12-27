---
paths:
  - "knip.jsonc"
---

# Knip Configuration & Policy

Root `knip.jsonc` is intentionally comment-free; every override's rationale lives here.

## Policy

- **Diagnostic, never a gate**: neither CI nor `pnpm run ci` runs Knip. The PR `Code quality` comment diffs both passes against the base - `pnpm knip` (default) and `pnpm knip:production` (`--production --strict`: shipped code only, workspace isolation) - so a change sees only what it adds or resolves ([quality-report.md](../ops/quality-report.md)); run them locally for the whole repo.
- Never blanket-`ignore`. Prefer scoped patterns: `ignoreIssues`, `ignoreFiles`, production-only suffixes (`"dep!"`, `"!pattern!"`).
- An export kept solely for unit tests carries a bare JSDoc `@internal` tag (production mode ignores tagged exports, so tests never mask dead shipped API); the tag is the whole reason, no prose restating "exported for tests". It is the last resort: the authoring gate in [testing.md](testing.md) tests through the real entry first.
- Auto-fix unused dependencies and catalog entries with `knip --fix --fix-type dependencies,catalog`; agent-readable output: `pnpm knip:agent` (`--reporter symbols`). After `--fix`, review the diff, run `pnpm install` (the fix edits manifests, not the lockfile, so `--frozen-lockfile` would fail), then `pnpm run check`.
- Generated files resolve cleanly today (`routeTree.gen.ts`; `.cloudflare/**` is gitignored, and Knip skips gitignored files). If one ever false-positives, use a scoped `ignoreIssues`, never a blanket `ignore`.

## Root options

- `includeEntryExports: true`: every workspace is `private`, so entry and barrel files (`packages/*/src/index.ts`) get full unused-export auditing.
- `treatConfigHintsAsErrors: true`: a stale or redundant override (e.g. an `entry` a plugin now provides) makes `pnpm knip` exit 1 instead of rotting silently.

## Workspace overrides

- **Both app keys** (`apps/front-*`, `apps/!(front-*)`): Knip's Cloudflare plugin discovers `cloudflare.config.ts` through the `cf` dependency. `includeEntryExports: false` - an app's entry exports are consumed where Knip cannot see (the config's default export by cf and the Vite plugin, the Worker entrypoint's by the runtime); the Wrangler plugin's exemption for `main` exports went away with the Wrangler config.
- **`apps/front-*`**: `ignoreDependencies` entries suffixed `!` apply in production mode only - `@tanstack/*-devtools` (imported by `AppDevtools.tsx`, lazy-loaded behind `import.meta.env.DEV`, a conditional Knip's static graph cannot evaluate) and `tailwindcss` (consumed through `@tailwindcss/vite` and `@import "tailwindcss"`). `project` excludes test helpers, Vitest setup, the Playwright script and the build environment fingerprint script only in production. Standard Knip checks both `browser:check` and `build:env`.
- **`apps/!(front-*)`**: every non-SPA app (`worker-*` today; `queue-*` / `webhook-*` / `mcp-*` later). A negation, not a prefix list, because `treatConfigHintsAsErrors` makes a key that matches nothing a hard error, so future prefixes cannot be declared ahead of time. The benchmark and local browser gateway run through package scripts. Only the production pass excludes those two test drivers.
- **Root `"."`**: `hooks/codex/run.mjs!` and `hooks/tests/codex.mjs!` are invoked by JSON wiring and shell scripts. Declare both as entries in both passes and follow their imports. `project` excludes `.agents/**` (vendored skills from `skills-lock.json`; the Vitest plugin's default glob would make their `*.test.cjs` entries), in both forms - `"!.agents/**"` for the default pass and `"!.agents/**!"` for production mode, which reads only `!`-suffixed patterns. The restated default glob must keep `css` (the Tailwind plugin compiles it) or `treatConfigHintsAsErrors` fails on a compiled-extension hint. Not `ignore` / `ignoreFiles`: both still analyze the files. Same boundary as `ignorePatterns` in `.oxlintrc.json`. The default pass checks `hooks/sync-rules.mjs` through the package scripts `hooks:test` and `rules:sync`. The production pass excludes that development tool.
- **Root `ignoreDependencies`** (both passes): `wrangler` - kept only for the Wrangler-only commands (`tail`, `secret put`, `preview secret put`) run through `pnpm exec wrangler` from scripts and by hand, which Knip does not read; `skills` - the pinned skills CLI, run only as `pnpm exec skills` inside `.agents/skills/skills-update/scripts/*.sh`, which Knip does not parse; `@vitest/ui` - launched as a CLI by the DevTools Vitest dock, never imported, and the root has no Vitest config for Knip's plugin to bind to. It is a root devDependency on purpose: an app-local install fails the DevTools Vitest dock with `VTDT0001`, so never move it into an app ([vite-config.md](../frontend/vite-config.md)).
- **Root `ignoreBinaries`** applies only to the production pass. The Actions scripts invoke `changeset` in `changesets/lib.mjs` and `cf` in `lib/deploy-check.mjs`. CI installs both development dependencies before invoking them. The default pass still verifies both binaries.
- **`packages/vitest-config`**: `ignoreFiles: ["src/package-root.d.ts"]` (sidecar declarations for `package-root.js`; unlike `ignore`, the file stays analyzed for exports, types, and unresolved imports); root `ignoreWorkspaces: ["packages/vitest-config!"]` (production mode only - build/test-time helper, never shipped).
