---
id: cspell
summary: spelling coverage, project dictionary and editor diagnostics
families: [toolchain]
packages: [cspell]
paths: [cspell.json, .cspell/**, .vscode/settings.json]
---

# CSpell

## Ground truth

- **Collector**: CSpell CLI, configuration schema, dictionaries and exit codes.
- **Web fallback**: `cspell.org` and `github.com/streetsidesoftware/cspell` releases.
- **Version currency**: compare the catalog with the installed CLI and its schema.

## Scope

Read `cspell.json`, `.cspell/project-words.txt`, editor settings and root spell scripts.

## Probe

Run `pnpm spell:check` and `pnpm spell:words`. Do not change the dictionary.

## Axes

- **Coverage**: check dotfiles, exclusions, generated output and dictionary paths.
- **Accuracy**: distinguish project vocabulary from typos and overly broad ignores.
- **Agent loop**: confirm the word list and file diagnostics agree.

## Critical when

The checker silently skips authored files because its configuration no longer loads.

## Overlaps

Formatting belongs to OXC.

## Accepted

Spelling is a diagnostic outside the CI gate.
