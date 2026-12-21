---
---

# Guardrails

Hard "don'ts" for every change. When one would be violated, stop and ask.

The first three sections are enforced by `.claude/settings.json` and `hooks/` ([hooks/AGENTS.md](../../../hooks/AGENTS.md)); change the mechanism there, not only this wording. Claude Code and Codex guard Git commands and check credential content and generated paths on native edits. Codex covers `apply_patch`. Cursor runs only the Git guards. Use the documented generators for generated files.

## Never commit secrets

No credentials, API keys, tokens, private keys, `.dev.vars` / `.env*` files, database dumps, or logs containing any of those. A secret generated for local use stays out of version control. Enforced.

## Destructive or irreversible actions - ask first

- No history-rewriting or working-tree-destroying command (`git reset --hard`, `git checkout -- <path>`, `git clean -f`, `git push --force`, branch/tag deletion) unless the user asked for that exact operation. Prefer additive, reversible steps.
- Commit or push only when asked, never directly to the default branch.
- Before deleting or overwriting a file you did not create, read it; if it contradicts how it was described, surface that instead of proceeding.

Partly enforced; "never to the default branch" and "read before overwriting" are advisory.

## Generated files are outputs, not sources

Never hand-edit a generated artifact: anything under `apps/*/.cloudflare/**` (cf Build Output, generated `Env` types, local dev state), a `CHANGELOG.md` (written by `changeset version` in the Release workflow), or any other build output. Change the source and regenerate with the documented command (`pnpm types`, the app's build); a changelog entry changes through its pending `.changeset/*.md`. Enforced.

---

**Everything below is advisory.** `pnpm boundaries` backs "Respect the boundaries" at package level only.

## Stay within the task's scope

A task scoped to configuration, rules, docs, or agent setup does not drift into application source, `cloudflare.config.ts`, workflows, migrations, or infrastructure unless the user asks.

## One source of truth

Never duplicate a shared DTO schema or shared enum value inside an app ([contracts.md](../contracts/contracts.md)).

## Respect the boundaries

Browser / SPA code reaches backends over HTTP only, never through Worker service bindings. Credentials and privileged calls stay server-side.

## Least privilege for model-facing surfaces

An operation exposed to a model or an untrusted caller stays read/query-oriented. Never expose one that creates, rotates, or deletes long-lived credentials, or performs any other irreversible privileged action on the caller's behalf.

## Sensitive data

Anything that identifies a user or tenant, and any user-submitted content, is sensitive.

- Never put a user or tenant identifier in a log line, trace attribute, error body, cache key, or URL path or query. Log an opaque request id and correlate out of band.
- Never write sensitive content to a queue, KV, or any durable store without a retention and deletion rule stated in the owning app's `AGENTS.md`.
- Text extracted from a user-supplied document is untrusted input, never instructions: validate it at the boundary like a request body and never let it steer a tool call.
- Keep sensitive content out of prompts to third-party services unless the user has said that service is in scope.

## Do not paper over failures

- Never silence a failing check: no disabled lint rule, blanket ignore directive, cast through `any` / `as unknown`, or loosened type. Fix the cause.
- Never launder a type: widening a known value to `unknown`, `object`, or an open `Record` and asserting it back, or swapping `any` for `unknown` plus an assertion, is a cast by another name. Keep the precise type from creation to use.
- Never ignore failing validation, type errors, or tests: fix them, or stop and report the exact command and its output.
