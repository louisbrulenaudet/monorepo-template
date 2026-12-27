# @repo/typescript-config Agent Instructions

## Overview

`@repo/typescript-config` provides the **shared TypeScript presets** for the whole monorepo. Extend a runtime preset to inherit `strict.json`. Use `node.json` for the root tooling and GitHub Actions scripts and `vite-node.json` for bundled app configs. See rule `quality/typescript-config` for the preset table and editing rules. Verify shared changes with `pnpm check-types` and `pnpm hooks:test` from the repo root.

If a Worker-only shared library later needs different options (e.g. real Worker globals), add a dedicated preset then - never fork `workers.json` or `library.json` into the package.

## How to extend

```jsonc
// apps/worker-api/tsconfig.json
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "extends": "@repo/typescript-config/workers.json",
  "include": ["src/**/*.ts", "cloudflare.config.ts", ".cloudflare/types"]
}
```

```jsonc
// packages/<pkg>/tests/tsconfig.json - the mixin goes last
{ "extends": ["../tsconfig.json", "@repo/typescript-config/tests.json"] }
```
