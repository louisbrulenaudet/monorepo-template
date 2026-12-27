import assert from "node:assert/strict";
// This file is generated after linting on a clean checkout.
const entry = new URL(
  "../.cloudflare/output/v1/workers/default/bundle/index.js",
  import.meta.url,
);
/** @type {unknown} */
const worker = await import(entry.href);
assert.ok(typeof worker === "object" && worker !== null && "default" in worker);
/**
 * @param {unknown} value
 * @returns {value is { fetch: (request: Request, bindings: typeof env) => unknown }}
 */
function isGateway(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    "fetch" in value &&
    typeof value.fetch === "function"
  );
}
const app = worker.default;
assert.ok(isGateway(app), "Expected a compiled Worker with a fetch handler");

const origin = "http://localhost:5174";
const env = {
  CORS_ORIGINS: origin,
  SENTRY_DSN: "",
  ENVIRONMENT: "dev",
  CF_VERSION_METADATA: { id: "local" },
};

for (const { path, body, expected } of [
  { path: "health", expected: 200 },
  { path: "echo", body: { message: "hello" }, expected: 200 },
  { path: "echo", body: {}, expected: 400 },
]) {
  /** @type {number[]} */
  const samples = [];
  for (let i = 0; i < 550; i++) {
    const request = new Request("http://localhost/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const start = performance.now();
    /** @type {unknown} */
    // oxlint-disable-next-line no-await-in-loop -- Measure one request at a time.
    const response = await app.fetch(request, env);
    assert.ok(response instanceof Response);
    // oxlint-disable-next-line no-await-in-loop -- Include the complete body in each sample.
    await response.arrayBuffer();
    assert.equal(response.status, expected);
    if (i >= 50) {
      samples.push(performance.now() - start);
    }
  }
  samples.sort((a, b) => a - b);
  console.log(
    path,
    expected,
    "p50/p95/p99 ms",
    ...[0.5, 0.95, 0.99].map((q) =>
      samples[Math.ceil(samples.length * q) - 1].toFixed(3),
    ),
  );
}
