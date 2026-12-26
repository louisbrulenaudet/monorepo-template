# Monorepo Agent Instructions

## Project Overview

A minimal, production-oriented monorepo starter: **pnpm workspaces** + **Turborepo**, **Cloudflare Workers** + **Hono**, and a **React (Vite) SPA** styled with **Tailwind CSS v4**. `front-app` talks to `worker-api` over **HTTP**; Worker-to-Worker calls use **service-binding RPC**. Architecture diagram: [README.md](README.md).

## Quick Start

`pnpm install`, then `pnpm dev` (all dev servers). One-time machine setup (`cf` telemetry off, `pnpm run login:cloudflare` / `login:turbo`, `pnpm prepare` for the Vite+ pre-commit hooks): README "Getting started".

A new worker under `apps/` needs `monorepo.role` (`http-gateway` for the single gateway, `frontend` for an SPA; `apps.mjs` rejects a second gateway), `monorepo.deployOrder` (lower promotes first: callees before callers, so RPC `worker-*` / `queue-*` before the gateway and the gateway before the SPAs that call it), and `monorepo.healthPath` (public probe path, or `null` for no public HTTP surface) in its `package.json`, then `pnpm install` before turbo commands. Nothing else lists apps: the changeset group, the root `--filter='./apps/*'` scripts, and CD all discover them.

## Worker Prefixes

| Prefix | Example | Role | Production surface |
|--------|---------|------|--------------------|
| `worker-api` | `worker-api` | HTTP gateway (sticky name) | Public HTTP only |
| `worker-` | `worker-account` | Business logic | **RPC only** via service bindings |
| `queue-` | `queue-email` | Queue-only consumer | `queue()` handler; no public HTTP |
| `webhook-` | `webhook-example` | External webhook ingress | Public HTTP for provider callbacks |
| `mcp-` | `mcp-tools` | MCP server | Public HTTP MCP (SSE / streamable HTTP); tools call `worker-*` via RPC |
| `front-` | `front-app` | React SPA | Vite → gateway over HTTP only |

A Worker that is both RPC and a queue consumer keeps prefix **`worker-*`** with the dual-handler layout; **`queue-*`** is for queue-only consumers.

## Where to Put Things

App-local detail: `apps/*/AGENTS.md` and `packages/*/AGENTS.md`.

| Task | Location |
|------|---------|
| HTTP route | `apps/worker-api/src/routes/<feature>.ts` → mount in `src/index.ts` |
| Zod schemas | `packages/dtos-common/src/{api,rpc,queue,webhook}/` |
| Shared enums | `packages/enums-common`; worker-local under `apps/<worker>/src/enums/` |
| Request id (`X-Request-Id`) | `requestIdMiddleware` in `packages/hono-middleware`: minted per request by the gateway, never sent by the SPA |
| Hono middleware shared by public-HTTP Workers | `packages/hono-middleware` (one export per middleware; each app registers them in its own `index.ts`) |
| DB schema / migrations | `apps/<owner>/src/db/` (one owner; never `packages/db-*`) |
| Frontend feature | `apps/front-app/src/{pages,routes,services,hooks,components}/` |
| Agent rules | `.claude/rules/<cat>/<name>.md` **and** its `.cursor/rules/<cat>/<name>.mdc` twin, in the same change (rule `core/agent-instructions`) |
| Bindings / secrets | `env` in `apps/<worker>/cloudflare.config.ts`: `bindings.text()` for plain values, `bindings.secret()` for secrets with a `bindings.text()` fake in the `test` mode |
| Tests (unit) | `apps/<app>/tests/` + `@repo/vitest-config` (Node, `front-*`) or `@repo/vitest-config/workers` (Cloudflare pool, every Worker); every new test passes the authoring gate in rule `quality/testing` |
| Tests (multi-Worker integration) | Wrangler `createTestHarness()` from a Node suite - only once a second Worker + service binding exists, and never replacing the per-app pool suites; see [`packages/vitest-config/AGENTS.md`](packages/vitest-config/AGENTS.md) |

Queue-only / dual-handler workers: `handlers/request.ts`, `handlers/message.ts`, shared `services/`, minimal `index.ts`.

## Environment

Node 26 (≥ 26.12.1, the October 2026 security release) and the exact pnpm version pinned in root `package.json`. A Worker app may keep a gitignored `.env` for local secret values, which `cf dev` loads; the shell works too (`SENTRY_DSN=<dsn> pnpm dev`; Turbo passes `SENTRY_DSN` through to `worker-api#dev`), and unset leaves Sentry off in dev. Never a `.dev.vars`: it breaks the Vitest pool, which skips only an unreadable `.env`. The agent sandbox denies reading a Worker `.env`, and the Cloudflare Vite plugin aborts on an env file it cannot read, so `.claude/settings.json` sets `SKIP_ENV_FILES=1` and each app's `vite.config.ts` turns it into `envDir: false`: sandboxed `cf dev` / `cf build` start without the `.env` values (Sentry off). Every `front-app` `.env*` file holds only public `VITE_*` values; frontend dev overrides go in `.env`, which the sandboxed dev server skips in favor of the `src/config/env.ts` defaults. Local ports: rule `backend/ports`.

A worktree is a fresh checkout: run `pnpm install --frozen-lockfile --prefer-offline` in it before any turbo command. Sparse-checkout and `.worktreeinclude` policy: rule `core/worktrees`.

## cf CLI

Cloudflare tooling is the `cf` CLI over each app's typed `cloudflare.config.ts`, run through the package scripts or `pnpm --filter=<app> exec cf …`, never a global install. The root `wrangler` devDependency stays only for `wrangler tail` and `wrangler preview secret put`; a single deployed secret goes up with `cf workers secrets update`. Find a command with `pnpm exec cf cli search "<task>"` - keep the query anonymous, the action and resource type only, never names, IDs, domains, or tokens - then read `<command> --help` (`cf schema <command words>` for the API request shape) and try it with `--dry-run` before running it. Results are JSON on stdout, messages and errors on stderr. In a non-interactive session a destructive command without `--force` exits 1; `--force` can also be an API parameter, so read `--help` before passing it. Never run `cf dev`, `cf build`, `cf deploy`, or `cf init` in a directory without `cloudflare.config.ts`: autoconfiguration rewrites the project. Agents never run `cf auth login`. Modes, bindings, Build Output, and the Local Explorer: skill `cf`.

## Root Scripts (pnpm)

`pnpm run` lists every root script. Non-obvious ones:

| Command | Description |
|---------|-------------|
| `pnpm run check` | Static checks run `types`, then lint, format, both syncpack checks, and the hook suite as parallel `//#` root tasks |
| `pnpm run fix` | `types`, `deps:fix`, `deps:format`, `lint:fix`, then `format:fix` (format last) |
| `pnpm run ci` | Full local PR gate: `pnpm run types`, `pnpm run boundaries`, one `turbo run --continue=dependencies-successful` of every check, `pnpm run audit`. Reports all failures in one pass |
| `pnpm run ci:affected` | Broader mid-task check with boundaries, affected static checks, types, tests, builds and deploy dry runs. Skips the release check, React Doctor and audit |
| `pnpm run ci:agent` | `ci` with `lint:agent`, `--output-logs=errors-only`, `--log-order=grouped` |
| `pnpm run ci:sandbox` | `ci:agent` minus `deploy:check`: `cf deploy --dry-run` stats the Worker `.env`, which the agent sandbox denies (rule `ops/ci`). Ask the user to run `pnpm run ci` for that check |
| `pnpm react-doctor` / `:changed` | Offline React Doctor scan of `front-*`; `:changed` after React edits (rule `frontend/react`) |
| `pnpm types` | `cf workers types` per Worker: regenerates the gitignored `.cloudflare/types/index.d.ts` (global `Env`) from `cloudflare.config.ts`. Cached by Turbo, and `check-types` depends on it |
| `pnpm spell:check` / `spell:words` | cspell over the repo, dotfiles included / unknown words only, one per line. Vocabulary: `.cspell/project-words.txt` (not in `check` or `ci`) |
| `pnpm knip` / `knip:production` / `knip:agent` | Unused files, exports, deps; `--production --strict`; one line per symbol. Diagnostic only, never in `ci` |
| `pnpm jscpd` / `jscpd:agent` | Whole-repo copy/paste scan (`.jscpd.json`); `:agent` prints the compact `ai` report. Report-only, never in `check` or `ci`: the PR `Code quality` comment shows only the duplication and Knip findings a PR adds or resolves (rule `ops/quality-report`) |
| `pnpm preview:deploy` / `preview:delete` | Worker Preview of every app (branch-slug name). Outward-facing; denied to agents (rule `ops/previews`) |
| `pnpm release:check` | Changeset gate, also in `ci`, `ci:agent`, `ci:sandbox`, and PR CI: fails when a shipped path or an app's runtime catalog entry changed with no changeset since `origin/main`, on a non-app name, a title over 100 characters or a heading, and on `major` without `CHANGESET_ALLOW_MAJOR=1`. Diffs tracked files only: `git add` a new changeset first |

**Dependencies:** add every third-party dependency to the catalog in `pnpm-workspace.yaml` and reference it as `"catalog:"` (one-offs install via `catalogMode: prefer` but fail `syncpack lint`); internal packages use `"workspace:*"`.

### Releases

Every app under `apps/` bumps together as one Changesets `fixed` group, so one `vX.Y.Z` tag is a valid release coordinate. Nothing is published to npm; a release is a git tag plus a Cloudflare Workers promote.

- **A PR that changes what an app ships carries a changeset naming the affected apps, never an `@repo/*` package**: `pnpm changeset --patch <app>[,<app>] -m '<title>'` (or `--minor`; `--empty -m '<reason>'` when nothing observable changes), then `git add` it and run `pnpm release:check`. Tests, docs, and tooling need none. Writing and bump rules: rule `ops/changesets`; the procedure: skill `changeset`.
- **Merging the `chore: release` PR is the release act; no `v*` tag is ever pushed by hand.** `gate` validates the merged commit on `main`, then the tag is cut and handed to CD.

Release state machine, recovery, and rollback: rule `ops/release`; contributor walkthrough: [`.changeset/README.md`](.changeset/README.md).

### Scoping

- Use `--filter=<pkg>` for a known workspace and `--affected` for changes across workspaces. Run Turbo from the root or with `pnpm -w` to include task dependencies. Never combine pnpm's `-w` with its `--filter` because that selects the root project too.
- **Lint, format, and syncpack are `//#` root tasks** - one whole-repo pass at repo-root CWD. Never `cd` into a package to lint; narrow with a path: `pnpm --filter=front-app run lint:check`. Why: rules `core/turborepo`, `quality/lint-config`.
- **Lint contract:** iterate with `pnpm lint:fix`, finish with `pnpm lint:agent` and read only that output (`file:line:col: severity plugin(rule): message help:`); never parse the TTY-dependent `lint:check` output. On a fresh clone, run `pnpm types` before a bare `pnpm lint:fix` / `pnpm lint:agent`: type-aware lint reads the gitignored `.cloudflare/types`, which `check`, `fix`, and the `ci*` scripts generate first. Suppressions: `oxlint-disable*` only (rule `quality/code-style`). Type checking stays with tsc via `turbo run check-types`.
- **Knip is a diagnostic, not a gate**: neither CI nor `pnpm run ci` runs it, and the PR `Code quality` comment lists what a change adds or resolves; never blanket-`ignore`; per-override rationale in rule `quality/knip`.

### Verifying a change (agents)

Start with the narrowest relevant check. After a failure, rerun the failing task while fixing it. Keep Turbo cache reads enabled unless fresh execution matters. Run the full gate on the final diff.

| Goal | Command |
|------|---------|
| One test file | `pnpm --filter=<ws> exec vitest run tests/<path>.test.ts` |
| One workspace's tests | `pnpm turbo run test --filter=<ws>` (add `check-types` before the filter to check both) |
| Affected type checks and tests | `pnpm run verify:affected` (use an explicit workspace filter above if the expected task is absent) |
| Fast static recheck | `pnpm run check` |
| After editing a `cloudflare.config.ts` | `pnpm check-types` runs `types` first |
| Mid-task build and deploy checks | `pnpm run ci:affected` |
| Full gate - required before finishing or opening a PR | `pnpm run ci`, or `pnpm run ci:agent` for machine-readable output |
| Full gate inside a sandbox | `pnpm run ci:agent`; when `deploy:check` hits `Operation not permitted` on a Worker `.env`, fall back to `pnpm run ci:sandbox` and hand `deploy:check` back to the user |
| Run, smoke, browser-check, local traces, Preview probe | skill `run-app` |

Use the harness's background tasks for long checks and dev servers (never a bare `&`). Continue independent work, collect results before reporting and stop servers when done. Prefer completion notifications to polling. When polling is necessary, bound retries and omit the final sleep.

## Agent tooling

Use the official `openaiDeveloperDocs` and `cloudflare-docs` MCP servers for Codex and Cloudflare questions. Send generic queries only. Keep repository content and credentials local.

For configuration changes read `.agents/skills/monorepo-agent-setup/SKILL.md` and [hooks/AGENTS.md](hooks/AGENTS.md). Give new workspaces an `AGENTS.md` and `CLAUDE.md` pair. Keep the review skills human-invoked.

**Codex** uses `.codex/hooks.json` to load the Claude rules and workspace guides. If hooks are unavailable or context is incomplete, read `.claude/rules/core/guardrails.md` and `.claude/rules/quality/{comments,simplicity,reporting}.md` first, then the target workspace guide and rules whose `paths` match. Read deferred instructions before editing. Inspect files first and use `apply_patch` for manual edits. Reassess a paused patch against the new instructions. Never commit, push, publish or perform destructive operations without an explicit user request. Production actions and previews remain operator-only.

- Batch independent reads in one tool call. Use `git cat-file --batch` for multiple Git objects and `rg` for searches across files.
- Check requested versions in `pnpm-workspace.yaml`, resolutions in `pnpm-lock.yaml` and installed versions with `pnpm --filter=<ws> list <pkg> --depth=0` for direct dependencies. Reserve registry requests for remote information such as available releases and advisories.
- Delegate substantial independent exploration to `explorer` or official source checks to `docs-researcher` when parallel work saves time. For risky changes ask `reviewer` for a separate review. Use at most two at once. Only the main thread edits, verifies findings and runs the delivery gate. These roles inherit permissions and follow read-only instructions.

In Claude Code use `explorer` or `planner` instead of built-in `Explore` or `Plan`, which skip the root guides and permanent rules. The two custom agents and `docs-researcher` are read-only by tools. `verifier`, `bundle-analyzer` and `reviewer` retain Bash and follow read-only instructions.

- **Main thread**: iterative work, phases sharing context, a small targeted change, latency-sensitive work.
- **Plan mode**: an uncertain approach or a multi-file change; skip it when the diff fits one sentence.
- **Skill**: a reusable procedure in the current context (`/review`, `/git-commit`).
- **Subagent**: output you will never re-read, a tool restriction the main thread cannot express, or a reviewer who is not the author. Never for a trivial or strictly sequential step, or one sharing mutable state with the main thread.
- In Claude Code parent `acceptEdits` overrides a subagent’s `permissionMode`. Omit `Edit`/`Write`/`Bash` for read-only agents.
- **Agents never write scratch files into the working tree.** Findings come back in the reply.

## Enforced Boundaries

`pnpm boundaries` (inside `pnpm run ci`) fails on tag violations; rules in root `turbo.json` `boundaries.tags`, rationale in rule `core/boundaries`.

- **Nothing may import an `app`**, its `cloudflare.config.ts` included. Worker-to-Worker: a service binding by Worker name in the caller's `cloudflare.config.ts` (`bindings.worker({ worker: "worker-foo-production" })`), never a package import.
- A new app/package needs `turbo.json` with `"extends": ["//"]` and a `tags` entry (`app`, `contracts`, `contracts-base`, `framework`, `lib`, or `config`).

## Decision Checklist

1. Worker-to-Worker call? **Service binding RPC**, not HTTP.
2. DB access? Schema + binding in **one** owning `worker-*` / `queue-*` under `src/db/` - never `packages/db-*`, never the same DB binding on multiple apps. Others use RPC or a queue.
3. Public HTTP only for gateway, webhooks, MCP, and frontends - not for business RPC or queue-only workers.
4. SPA to API? `front-*` and `worker-*` both build with the Cloudflare Vite plugin (`cf dev` / `cf build`), each its own Worker with its own `cloudflare.config.ts`; `front-*` is assets-only. Never co-locate the gateway as a Vite `auxiliaryWorkers` entry or put API routes in the assets Worker.
5. Testing a branch remotely? **Worker Previews** (the `ctx.isPreview` branch of `cloudflare.config.ts`, built under `--mode production`, + `pnpm preview:deploy`), never Version URLs or a new mode. A Preview's service bindings reach the **production** callee.

## Contribution

- HTTP contracts live in `@repo/dtos-common`; update `worker-api` and `front-app` together.
- CD ([`cd.yml`](.github/workflows/cd.yml), rule `ops/cd`) and branch Previews ([`preview.yml`](.github/workflows/preview.yml), rule `ops/previews`) are **paused** until the `CD_ENABLED` / `PREVIEWS_ENABLED` repository variables are `true`.
