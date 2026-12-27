---
paths:
  - ".claude/rules/**"
  - ".cursor/rules/**"
  - "**/AGENTS.md"
  - "**/CLAUDE.md"
  - ".claude/agents/**"
  - ".cursor/agents/**"
  - ".codex/**"
---

# Agent Instructions

How the instruction layers load, and how to edit them without growing context. Long-form layout and sync policy: `.agents/skills/monorepo-agent-setup/SKILL.md` (a human-only skill: Read it).

## Loading (Claude Code, verified)

- Root `CLAUDE.md` → `@AGENTS.md` and every rule without `paths` load at session start and in every custom subagent. Path-scoped rules and a nested `CLAUDE.md` → `AGENTS.md` load when a matching file is Read (subagents included) and then stay loaded. Built-in `Explore` / `Plan` skip root `CLAUDE.md`, `AGENTS.md`, and the always-on rules; they load nested guides and path-scoped rules only on file access.
- Markdown links are never followed: a link costs only its text, and the target loads only if an agent Reads it.

## Loading in Codex

- Edit the Claude source and run `pnpm rules:sync` to generate the Cursor body and globs. Keep Cursor descriptions in the `.mdc` header. Codex reads the Claude body and its optional `paths:` list of double-quoted globs. Run `pnpm hooks:test` after changing the format or patterns.
- Keep command policy in `.codex/rules/*.rules` and event wiring in `.codex/hooks.json`. Review new and changed hooks before use. Local setup and limits are in `hooks/README.md`.

## Placement

- **One fact, one home**: the file that loads at the fact's point of use. Files that load together - same `paths`, a rule plus the nested `AGENTS.md` of the directory it covers, anything plus the always-on layer - never restate each other.
- Always-on (root `AGENTS.md`, rules without `paths`): only what almost every task needs. Path-scoped rule: what matters while editing the matching files - pick `paths` by where the content is used, not by topic. Nested `AGENTS.md`: the package map and local workflows. Skill: multi-step procedures. `README.md`: humans.
- A config file's rationale lives in a rule scoped to that file ([knip.md](../quality/knip.md), [lint-config.md](../quality/lint-config.md)), and the config stays comment-free where [comments.md](../quality/comments.md) says so.

## Density

- Imperative bullets, one line each ([markdown-style.md](../quality/markdown-style.md)): the rule, then only the reason a reader would otherwise undo it.
- Do not restate what the triggering file already shows, what a hook, lint rule, or setting enforces (name the enforcer in one clause when the agent must know), or generic framework knowledge. No diagrams repeating a list, no doc-link lists, no history beyond one clause. Bold only a hard constraint.
- Remove a requirement only after showing it is stated elsewhere at the same point of use, enforced (hook, lint, settings, CI), or derivable from the file that triggers the rule.
