## Inspecting the SPA (state, source, devtools)

Replace `check42` with your open session's name. Read only the state you need.

```bash
pnpm exec playwright-cli -s=check42 --raw eval "() => { const s = window.__TSR_ROUTER__.state; return { status: s.status, matches: s.matches.map((m) => ({ routeId: m.routeId, status: m.status })) }; }"
pnpm exec playwright-cli -s=check42 --raw eval "() => window.__TSR_ROUTER__.options.context.queryClient.getQueryCache().getAll().map((q) => ({ status: q.state.status, fetchStatus: q.state.fetchStatus, error: q.state.error?.name }))"
pnpm exec playwright-cli -s=check42 --raw eval "(el) => el.closest('[data-tsd-source]')?.getAttribute('data-tsd-source')" <ref>
```

- `@tanstack/router-core` sets `window.__TSR_ROUTER__` in every browser build, and the query client rides in its `options.context`. Upstream does not document the global: after a router upgrade, re-check it with `grep -rn "__TSR_ROUTER__ = this" node_modules/.pnpm/@tanstack+router-core@*/node_modules/@tanstack/router-core/dist/esm/router.js`.
- In dev, `data-tsd-source="<file>:<line>:<col>"` (`@tanstack/devtools-vite` `injectSource`) maps a snapshot ref to the JSX that rendered it; on a primitive that spreads its props it names the call site.
- Browser warnings and errors land in the front-app dev task output (`server.forwardConsole`), and each `console.error` carries a `Go to Source` link (`enhancedLogs`).
- Load metrics: `eval` a buffered `PerformanceObserver` for `largest-contentful-paint` and `layout-shift` (never `getEntriesByType('layout-shift')`, which returns nothing); CDP metrics through `run-code "async (page) => { const c = await page.context().newCDPSession(page); await c.send('Performance.enable'); return (await c.send('Performance.getMetrics')).metrics; }"`. Dev serves unbundled ESM, so compare dev with dev only.
- Emulation and evidence: `set-color-scheme dark`, `set-reduced-motion reduce`, `set-forced-colors active`, `resize 320 640`, `screenshot --filename=<absolute path>`.
- Rolldown build data comes only from the analyze build (`VITE_API_BASE_URL=<origin> pnpm --filter=front-app run analyze`), written to `apps/front-app/node_modules/.rolldown/<sid>/logs.json` as NDJSON events (`ChunkGraphReady`, `AssetsReady`, `PackageGraphReady`); chunk sizes: the `bundle-analyzer` agent.

## Debugging a failing request locally

The Local Explorer that `cf dev` serves exposes read-only SQL over the traces and console logs it captured:

- `POST http://localhost:8700/cdn-cgi/local/explorer/api/local/observability/query` with `{"sql": "SELECT … FROM spans | logs …"}`. `spans` has `trace_id`, `span_id`, `parent_id`, `name`, `outcome`, `error`, `duration_ms`, `start_ms`. `logs` has `span_id`, `seq`, `level`, and `message`, where seq 0 is the request line.
- `GET http://localhost:8700/cdn-cgi/local/explorer/api/local/workers` - the bindings the local Worker sees.

The same API is served on `:5174` for front-app's assets Worker.
