---
id: skills
summary: vendored agent skills, lockfile and update scripts
families: [toolchain]
packages: [skills]
paths: [skills-lock.json, .agents/skills/skills-update/**, .agents/skills/monorepo-agent-setup/**, .claude/skills/**]
---

# Skills CLI

## Ground truth

- **Collector**: Vercel Skills CLI, lockfile format, discovery and update flags.
- **Web fallback**: `github.com/vercel-labs/skills` releases and `skills.sh/docs`.
- **Version currency**: compare scripts with the installed CLI and release notes.

## Scope

Read `skills-lock.json`, the skills-update scripts, root scripts and project skill links.

## Probe

Inspect the installed CLI source and compare recorded skill names with local directories. Never install, run remote skills or refresh the lockfile during review.

## Axes

- **Reproducibility**: verify source identities, lockfile fields and CLI flags.
- **Ownership**: distinguish project skills, vendored skills and pnpm-generated links.
- **Agent loop**: check discovery paths and preserve human-only invocation boundaries.

## Critical when

An update can overwrite a project-owned skill or silently switch sources.

## Overlaps

The pnpm companion owns dependency skill permissions and generated links.

## Accepted

Project-owned skills need no upstream lock entry.
