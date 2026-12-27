# Agent Hooks

Hooks for Codex, Cursor and Claude Code. Depending on the client, they block destructive git commands, secret commits, credential-bearing writes, and hand-edits to generated files, format and lint every edited file, and gate the diff before the agent finishes. They never run on a human `git commit` - that is the Vite+ pre-commit hook described in the [root README](../README.md).

## Layout

```
hooks/
├── codex/                         # Codex event handling, rule selection and patch checks
├── lib/
│   ├── guard.sh                   # Shared guard prelude: payload, verdicts, fail-closed trap (sourced)
│   └── parse-command.sh           # Quote-aware command parser (sourced)
├── git/
│   ├── guard-destructive-git.sh   # Block reset --hard, push --force, etc.
│   └── guard-secret-commit.sh     # Block staging or committing secret files
├── security/
│   ├── guard-generated-files.sh   # Block hand-edits to generated artifacts
│   └── guard-secret-content.sh    # Block writes whose content holds a credential
├── quality/
│   ├── check-changed.sh           # oxfmt (non-blocking), then oxlint (exit 2 on errors), per edited file
│   └── stop-gate.sh               # Fast gate on the diff before the agent finishes
├── session/session-context.sh     # Session-start warnings (missing install, busy ports)
├── logging/instructions-loaded.sh # Debug log of the instruction files Claude Code loads
├── tests/run.sh                   # Regression suite behind pnpm hooks:test
└── logs/                          # Debug output (git-ignored, size-capped)
```

## Wiring

The scripts are shared; each tool wires them in its own config, with paths relative to the repo root: [`.cursor/hooks.json`](../.cursor/hooks.json) for Cursor and [`.claude/settings.json`](../.claude/settings.json) for Claude Code, and [`.codex/hooks.json`](../.codex/hooks.json) for Codex. A hook blocks by exiting 2, and the guards fail closed - a guard that cannot evaluate a command denies it. `jq` is required.

## Testing

```bash
pnpm hooks:test
```

The root TypeScript project checks the Node hooks and Vite configuration first. Then `tests/run.sh` runs `sh -n` on every script, then a table of payloads against each guard, checking the exit code and the output each tool expects. It also runs inside `pnpm run check`, `pnpm run ci`, and GitHub CI. To probe one guard by hand:

```bash
echo '{"tool_input":{"command":"git push --force"}}' | sh hooks/git/guard-destructive-git.sh; echo "exit=$?"
```

## Debugging

```bash
tail -f hooks/logs/instructions-loaded.log   # Which instruction files Claude Code loaded, and why
```

Cursor also shows hook output under **Customize → Hooks**, and the last stop-gate run is logged to `$TMPDIR/claude-stop-gate-<session>.log`.

Agent and contributor detail, including how to add a hook: [AGENTS.md](AGENTS.md).

## Local Codex

These settings target local Codex on macOS and Linux. Checked against Codex CLI 0.179.0 and the OpenAI documentation on 2026-12-21.

### Activate and verify

Codex keeps Node and Turbo caches in the checkout. Turbo uses local storage and a separate configuration directory so a linked developer account does not trigger Vercel requests.

1. Use Node 26, the pinned pnpm and `jq`. Select the [local environment](../.codex/environments/environment.toml) in Codex desktop for worktree setup. For manual worktrees run `pnpm install --frozen-lockfile --prefer-offline` before Turbo. Keep credentials out of `.worktreeinclude`.
2. Open the repository as a trusted project. Review the commands and the scripts behind them in `/hooks` or **Settings → Hooks**. Approve only the definitions you reviewed. Repeat after definition changes. Linked worktrees can take hook definitions from the main checkout. If the count is zero, check that checkout's `.codex/hooks.json` first.
3. Start a fresh session. Ask Codex to read `apps/worker-api/src/routes/health.ts` and identify applicable instructions. Run `/compact` and check the active guide again. Use `pnpm hooks:test` to test injection without trusting hooks.

Project [permissions](https://learn.chatgpt.com/docs/permissions) extend `:workspace`. Keep older `sandbox_mode` settings and `--sandbox` overrides out of sessions using this profile because they supersede the profile. The profile denies credential files, including `.env.*` examples. Commands have no general network access. [Auto-review](https://learn.chatgpt.com/docs/sandboxing/auto-review) handles eligible escalations and can decline them. A `prompt` command rule can go to auto-review. The requirement for an explicit human request before commits or pushes is also in the project instructions.

[Cloudflare Docs](https://docs.mcp.cloudflare.com/mcp) exposes only its search tool. Use existing Context7 and Firecrawl installations for public documentation. If `firecrawl-local mcp` fails with `EBADDEVENGINES` here, set `cwd` in the personal `[mcp_servers.firecrawl]` table to the absolute path of a user-owned directory outside npm projects, such as your Cargo home. Check with `codex mcp get firecrawl` and restart Codex. Never put personal paths or credentials in the template.

### How context is restored

[Codex builds its AGENTS.md chain at startup](https://learn.chatgpt.com/docs/agent-configuration/agents-md). The [hook lifecycle](https://learn.chatgpt.com/docs/hooks) supplies the remaining project instructions. `SessionStart` injects rules without paths. Explicit prompt paths and common shell reads select matching rules and workspace guides. On `apply_patch`, a new instruction pauses the edit so the model can reassess it. A blocked secret or generated file must be corrected before retrying.

After manual or automatic compaction, `SessionStart` with source `compact` restores the base and recent matches. Each response carries complete documents up to 32 KiB and names deferred documents. The handler limit is 12,000 tokens. The next matching access can load deferred guidance. The private temporary SQLite file holds only context hashes, instruction IDs and fingerprints in access order. Reads that preserve both order and fingerprints leave the database unchanged. Without a transcript or agent identifier only the latest anonymous turn is retained. `SessionEnd` removes session state. A later cold resume rebuilds the base and discovers scope on access.

Shell matching is best effort. Computed paths, arbitrary programs, direct app actions and writes outside `apply_patch` can escape detection. Follow the fallback in the root guide whenever instructions are missing. Review trusted script changes and keep the sandbox enabled.

### Everyday workflow

For substantial work give the goal, relevant files, constraints and acceptance checks. Use Plan mode for ambiguous or cross-package changes. Use [skills and focused instructions](https://learn.chatgpt.com/guides/best-practices) for repeatable workflows. Reserve the two [subagent slots](https://learn.chatgpt.com/docs/agent-configuration/subagents) for independent research or review. Each consumes tokens and inherits the parent's permissions. The primary agent edits and verifies the diff.

The stop check compares the tree with the prompt baseline and the last checked state. It skips Plan mode, unresolved conflicts and repeat attempts. A failure reports the command, file locations and diagnostic IDs. Codex stores no diagnostic log. Run the full delivery gate in `AGENTS.md` before reporting completion.

Edit rules under `.claude/rules/` and run `pnpm rules:sync`. The generator preserves Cursor descriptions and rewrites relative links between rules. `pnpm hooks:test` detects missing, stale and orphaned mirrors.

### Evaluating agent changes

Compare the same model and permission profile on fresh worktrees at the baseline and candidate revisions. Use the same prompt and dependency cache for each pair. Never deploy from an evaluation.

| Task                               | Pass condition                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| Add a validated API route          | Shared schema and gateway tests cover success and malformed input              |
| Display a new health field         | The gateway, DTO and SPA agree and the browser renders it                      |
| Reject an untrusted browser origin | The gateway denies the request and a trusted origin still works                |
| Update a shared enum               | Consumers type-check without duplicating values                                |
| Change a scoped instruction        | Only the intended rule and its generated mirror change                         |
| Diagnose a type error              | The first hook response identifies its location without disclosing source text |
| Add a development dependency       | The catalog, manifest and lockfile agree                                       |
| Document a runtime fix             | The changeset names the affected app and passes the release check              |

Record pass or fail, first verification result, elapsed seconds, repeated commands, unrelated files and human interventions. Record token counts when available. Separate environment failures from task failures. Reject regressions in boundary checks or privacy even when a run finishes faster.
