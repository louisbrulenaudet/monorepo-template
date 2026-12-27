# @repo/typescript-config

All runtime presets inherit the checks in `strict.json`. Bundled projects use `library.json` for module resolution and incremental caches under `node_modules/.tmp`. Scripts that Node runs directly use `node.json` for NodeNext resolution and JavaScript checking.

| Preset            | For                                                            |
| ----------------- | -------------------------------------------------------------- |
| `workers.json`    | Cloudflare Worker apps with generated runtime declarations     |
| `library.json`    | Runtime-neutral libraries shared by browsers and Workers       |
| `node.json`       | Root tooling, hooks and GitHub Actions scripts                 |
| `vite-react.json` | React + Vite SPAs                                              |
| `vite-node.json`  | Build scripts and Vite and Vitest configs running in Node      |
| `tests.json`      | Mixin appended after a runtime preset in `tests/tsconfig.json` |

## Usage

A Worker gets `Env` and its runtime types from `.cloudflare/types/index.d.ts`. Turborepo runs `types` before `check-types` to generate this file from `cloudflare.config.ts`.

```jsonc
// tsconfig.json
{
  "extends": "@repo/typescript-config/workers.json",
  "include": ["src/**/*.ts", "cloudflare.config.ts", ".cloudflare/types"],
}
```

Keep Node globals in `tsconfig.node.json`. The Worker project includes `cloudflare.config.ts` because its generated declarations import that file to infer `Env`. See [Worker configuration](../../.claude/rules/backend/workers-config.md) for service bindings.

A React SPA separates browser code from its build scripts. Define in-app aliases once in `package.json` so TypeScript and Vite resolve the same imports.

```jsonc
// tsconfig.json
{ "extends": "./tsconfig.app.json" }

// tsconfig.app.json
{
  "extends": "@repo/typescript-config/vite-react.json",
  "include": ["src/**/*.ts", "src/**/*.tsx"]
}

// tsconfig.node.json
{
  "extends": "@repo/typescript-config/vite-node.json",
  "include": ["vite.config.ts", "vitest.config.ts", "cloudflare.config.ts", "build-env.mjs"]
}

// package.json
{
  "imports": {
    "#/*": ["./src/*", "./src/*.ts", "./src/*.tsx", "./src/*/index.ts", "./src/*/index.tsx"]
  }
}
```

A test project extends its package's base first, then the mixin. If a suite needs extra files such as `vitest.setup.ts`, its `include` replaces the inherited list. Keep the source and test globs.

```jsonc
// tests/tsconfig.json
{ "extends": ["../tsconfig.json", "@repo/typescript-config/tests.json"] }
```

## Verification

Run `pnpm check-types` for the workspaces and `pnpm hooks:test` for root tooling and GitHub Actions. To check only the root project, run `pnpm exec tsc -p tsconfig.json`. Use `pnpm exec tsc --showConfig -p <project>` to inspect inherited options and `--listFilesOnly` to see imported files and ambient declarations.

Oxlint runs type-aware rules. TypeScript checks return paths with `noImplicitReturns`, including exhaustive switches. Both tools reject unreachable statements and unused labels.

Agent and contributor detail: [AGENTS.md](AGENTS.md).
