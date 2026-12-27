---
paths:
  - "apps/**/*.{ts,tsx}"
  - "packages/**/*.ts"
---

# Code Style

OXC decides style ([lint-config.md](lint-config.md)): match the surrounding file, let `oxfmt` decide layout, and fix every warning - any warning fails CI.

- Handlers (routes, tools) stay thin: validate at the boundary, delegate I/O to a client or service module, then map the response. No business logic inline in a handler.
- Derive types from their source of truth instead of hand-writing shapes ([contracts.md](../contracts/contracts.md)).
- `unknown` belongs only at an I/O boundary: a Zod parser, a type predicate's subject, an error / `cause` handler. Parse there and pass the domain type onward; never thread `unknown` / `object` / `Record<string, unknown>` through signatures or re-narrow with ad-hoc `typeof` chains.
- Preserve inferred keys with `const handlers = { start } satisfies Record<string, Handler>`. Use `as const` for literal values. Narrow other values with a guard or a schema.
- Handle each union member explicitly. For a lookup, `satisfies Record<Status, Label>` makes a missing key a type error.
- Await or return promises. In a synchronous event handler, use `void` only if the operation already handles rejection. `void` alone cannot catch an error.
- Reserve `// oxlint-disable-next-line <rule> -- <reason>` for a verified false positive. Explain the invariant the rule missed.

## Strict compiler flags

`strict.json` in `@repo/typescript-config` rejects ordinary-looking code; write to these from the start:

| Flag | Forces |
|------|--------|
| `exactOptionalPropertyTypes` | An optional prop may be absent, never explicitly `undefined`: `{ x: undefined }` is not assignable to `{ x?: string }` - omit the key |
| `noUncheckedIndexedAccess` | Array and index-signature reads yield `T \| undefined`: narrow before use |
| `noPropertyAccessFromIndexSignature` | Index-signature keys use bracket notation, not dot |
| `verbatimModuleSyntax` | Type-only imports say `import type`, or they survive into JS |
| `erasableSyntaxOnly` | No runtime TS constructs - no `enum`, namespaces, or parameter properties (hence `as const` value sets) |
| `noImplicitOverride` | Subclass overrides are marked `override` |
