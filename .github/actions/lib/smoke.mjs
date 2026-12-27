import { setTimeout } from "node:timers/promises";
import { parseArgs } from "node:util";

import { readApps } from "./apps.mjs";
import { prop } from "./json.mjs";

const FOREIGN_ORIGIN = "https://smoke-foreign-origin.invalid";
const READY_ATTEMPTS = 6;
const READY_DELAY_MS = 5000;

const { values } = parseArgs({
  options: {
    url: { type: "string", multiple: true, default: [] },
    "expect-version": { type: "string" },
    traces: { type: "boolean", default: false },
  },
});
const expectedVersion = values["expect-version"];
const annotate = process.env["GITHUB_ACTIONS"] === "true";

/**
 * @param {string} text
 * @returns {unknown}
 */
function parseJson(text) {
  try {
    return /** @type {unknown} */ (JSON.parse(text));
  } catch {
    return undefined;
  }
}

const apps = readApps();

/** @param {string} key An app name, or a `monorepo.role` exactly one app has */
function resolveApp(key) {
  const named = apps.find((app) => app.name === key);
  if (named) {
    return named;
  }
  const [match, other] = apps.filter((app) => app.role === key);
  if (!match || other) {
    throw new Error(
      `--url key "${key}" is neither an app name nor the monorepo.role of exactly one app`,
    );
  }
  return match;
}

/** @type {Map<string, string>} App name → base URL */
const overrides = new Map(
  values.url.map((pair) => {
    const eq = pair.indexOf("=");
    const base = pair.slice(eq + 1).replace(/\/+$/, "");
    if (eq < 1 || !URL.canParse(base)) {
      throw new Error(`--url expects <app or role>=<base-url>, got "${pair}"`);
    }
    return [resolveApp(pair.slice(0, eq)).name, base];
  }),
);

/**
 * @typedef {{
 *   name: string;
 *   dir: string;
 *   role: string;
 *   healthPath: string;
 *   base: string;
 * }} Target
 */

/** @type {Target[]} */
const targets = apps.flatMap((app) => {
  if (app.healthPath === null) {
    return [];
  }
  const { name, dir, role, healthPath } = app;
  const base =
    overrides.size > 0
      ? overrides.get(name)
      : `http://localhost:${app.devPort}`;
  return base ? [{ name, dir, role, healthPath, base }] : [];
});
if (targets.length === 0) {
  throw new Error("No app to probe: pass --url <app>=<base-url>");
}
const gateway = targets.find((t) => t.role === "http-gateway");
if (expectedVersion !== undefined && !gateway) {
  throw new Error("--expect-version requires an http-gateway target");
}

const { CF_ACCESS_CLIENT_ID, CF_ACCESS_CLIENT_SECRET } = process.env;
/** @type {Record<string, string>} */
const accessHeaders =
  CF_ACCESS_CLIENT_ID && CF_ACCESS_CLIENT_SECRET
    ? {
        "CF-Access-Client-Id": CF_ACCESS_CLIENT_ID,
        "CF-Access-Client-Secret": CF_ACCESS_CLIENT_SECRET,
      }
    : {};

/**
 * @typedef {{ status: number; headers: Headers; body: string; ms: number }} Reply
 *
 * @typedef {Reply | { error: string }} Outcome
 *
 * @typedef {{ label: string; ok: boolean; detail: string; hint?: string }} Check
 */

/**
 * @param {string} url
 * @param {{
 *   method?: string;
 *   headers?: Record<string, string>;
 *   body?: string;
 * }} [init]
 * @returns {Promise<Outcome>}
 */
async function probe(url, init = {}) {
  const started = performance.now();
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        ...(new URL(url).protocol === "https:" && accessHeaders),
        ...init.headers,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    const body = await res.text();
    const ms = Math.round(performance.now() - started);
    return { status: res.status, headers: res.headers, body, ms };
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    const code = prop(cause, "code");
    return { error: typeof code === "string" ? code : String(error) };
  }
}

/** @param {Outcome} outcome */
function describe(outcome) {
  if ("error" in outcome) {
    return `request failed: ${outcome.error}`;
  }
  return `${outcome.status} in ${outcome.ms}ms`;
}

/**
 * @param {Outcome} outcome
 * @param {string} name
 */
function header(outcome, name) {
  return "error" in outcome ? null : outcome.headers.get(name);
}

/**
 * @param {Target} t
 * @param {Outcome} outcome
 * @returns {Pick<Check, "hint">}
 */
function hint(t, outcome) {
  if ("error" in outcome) {
    return {};
  }
  if (outcome.status === 302 || outcome.status === 403) {
    return {
      hint: "Cloudflare Access is blocking the probe: set CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET to an Access service token.",
    };
  }
  if (t.role === "http-gateway" && outcome.status === 503) {
    return {
      hint: `A gateway 503 is the fail-closed CORS guard: set this deployment's corsOrigins in apps/${t.dir}/cloudflare.config.ts.`,
    };
  }
  return {};
}

/**
 * @param {Target} t
 * @param {Outcome} health
 */
function serving(t, health) {
  if (
    "error" in health ||
    health.status === 404 ||
    (health.status >= 520 && health.status <= 529)
  ) {
    return false;
  }
  return (
    t.role !== "http-gateway" ||
    expectedVersion === undefined ||
    prop(parseJson(health.body), "version") === expectedVersion
  );
}

/**
 * @param {Target} t
 * @param {number} [attempts]
 * @returns {Promise<void>}
 */
async function ready(t, attempts = READY_ATTEMPTS - 1) {
  if (attempts === 0 || serving(t, await probe(t.base + t.healthPath))) {
    return;
  }
  await setTimeout(READY_DELAY_MS);
  await ready(t, attempts - 1);
}

/**
 * @param {Target} t
 * @param {Target[]} frontends
 * @returns {Promise<Check[]>}
 */
async function checkGateway(t, frontends) {
  /** @param {string} origin */
  const preflight = (origin) =>
    probe(t.base + t.healthPath, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET" },
    });
  const allowedOrigins = frontends.map((f) => new URL(f.base).origin);
  const [health, missing, foreign, ...allowed] = await Promise.all([
    probe(t.base + t.healthPath),
    probe(`${t.base}/__smoke-not-found__`),
    preflight(FOREIGN_ORIGIN),
    ...allowedOrigins.map((origin) =>
      Promise.all([
        preflight(origin),
        probe(t.base + t.healthPath, { headers: { origin } }),
      ]),
    ),
  ]);

  const healthJson = "body" in health ? parseJson(health.body) : undefined;
  const version = prop(healthJson, "version");
  const missingJson = "body" in missing ? parseJson(missing.body) : undefined;
  const missingId = header(missing, "x-request-id");
  const foreignHeader = header(foreign, "access-control-allow-origin");
  /** @type {Check[]} */
  const checks = [
    {
      label: `GET ${t.healthPath} reports ok and a version`,
      ok:
        "status" in health &&
        health.status === 200 &&
        prop(healthJson, "status") === "ok" &&
        typeof version === "string" &&
        version.length > 0,
      detail: describe(health),
      ...hint(t, health),
    },
    {
      label: "sets X-Request-Id",
      ok: Boolean(header(health, "x-request-id")),
      detail: header(health, "x-request-id") ?? "missing",
    },
    {
      label: "unknown path returns the JSON 404 envelope",
      ok:
        "status" in missing &&
        missing.status === 404 &&
        prop(missingJson, "error") === "Not Found" &&
        Boolean(missingId) &&
        prop(missingJson, "requestId") === missingId,
      detail: describe(missing),
    },
    {
      label: "CORS refuses a foreign origin",
      ok:
        "status" in foreign && foreign.status === 204 && foreignHeader === null,
      detail: `${describe(foreign)} allow-origin=${foreignHeader}`,
    },
  ];
  allowed.forEach(([response, get], i) => {
    const allowedHeader = header(response, "access-control-allow-origin");
    const methods =
      header(response, "access-control-allow-methods")?.split(/,\s*/u) ?? [];
    checks.push({
      label: `CORS allows ${allowedOrigins[i]}`,
      ok:
        "status" in response &&
        response.status === 204 &&
        methods.includes("GET") &&
        allowedHeader === allowedOrigins[i] &&
        "status" in get &&
        get.status === 200 &&
        header(get, "access-control-allow-origin") === allowedOrigins[i],
      detail: `OPTIONS ${describe(response)}, GET ${describe(get)}, allow-origin=${allowedHeader}`,
    });
  });
  if (expectedVersion !== undefined) {
    checks.push({
      label: `serves version ${expectedVersion}`,
      ok: version === expectedVersion,
      detail: `version=${typeof version === "string" ? JSON.stringify(version) : "missing"}`,
    });
  }
  return checks;
}

/**
 * @param {Target} t
 * @returns {Promise<Check[]>}
 */
async function checkFrontend(t) {
  /** @param {string} route */
  async function checkRoute(route) {
    const page = await probe(t.base + route);
    return {
      label: `GET ${route} serves the SPA shell`,
      ok:
        "status" in page &&
        page.status === 200 &&
        page.body.includes('id="root"'),
      detail: describe(page),
      ...hint(t, page),
    };
  }
  return Promise.all([
    checkRoute(t.healthPath),
    checkRoute("/__smoke-deep-link__"),
  ]);
}

/**
 * @param {Target} t
 * @returns {Promise<Check[]>}
 */
async function checkOther(t) {
  const health = await probe(t.base + t.healthPath);
  return [
    {
      label: `GET ${t.healthPath}`,
      ok: "status" in health && health.status === 200,
      detail: describe(health),
      ...hint(t, health),
    },
  ];
}

if (overrides.size > 0) {
  await Promise.all(targets.map((t) => ready(t)));
}

const frontends = targets.filter((t) => t.role === "frontend");
const results = await Promise.all(
  targets.map((t) => {
    if (t.role === "http-gateway") {
      return checkGateway(t, frontends);
    }
    return t.role === "frontend" ? checkFrontend(t) : checkOther(t);
  }),
);

let failures = 0;
for (const [i, t] of targets.entries()) {
  console.log(`# ${t.name} (${t.role}) ${t.base}`);
  for (const c of results[i] ?? []) {
    console.log(`${c.ok ? "ok  " : "FAIL"} ${c.label} - ${c.detail}`);
    if (c.ok) {
      continue;
    }
    failures += 1;
    if (c.hint) {
      console.log(`     ${c.hint}`);
    }
    if (annotate) {
      const message = [c.label, "-", c.detail, c.hint ?? ""].join(" ").trim();
      console.log(
        `::error title=Smoke ${t.name}::${message.replaceAll("%", "%25")}`,
      );
    }
  }
}
if (overrides.size > 0) {
  for (const app of apps) {
    if (app.healthPath !== null && !overrides.has(app.name)) {
      console.log(
        `${annotate ? "::notice::" : "# "}${app.name} not smoked: no --url for it`,
      );
    }
  }
}

if (values.traces && gateway && overrides.size === 0) {
  const query = await probe(
    `${gateway.base}/cdn-cgi/local/explorer/api/local/observability/query`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      // Root span attributes are empty in local dev; the request line lives in
      // the span's first log entry, hence the join.
      body: JSON.stringify({
        sql:
          "SELECT s.outcome, s.duration_ms, s.error, l.message FROM spans s " +
          "LEFT JOIN logs l ON l.span_id = s.span_id AND l.seq = 0 " +
          "WHERE s.parent_id IS NULL AND l.message IS NOT NULL ORDER BY s.start_ms DESC LIMIT 10",
      }),
    },
  );
  const rows = prop(
    "body" in query ? parseJson(query.body) : undefined,
    "result",
    "rows",
  );
  console.log("# latest requests (local Explorer, newest first)");
  if (Array.isArray(rows)) {
    for (const row of /** @type {unknown[]} */ (rows)) {
      const [outcome, ms, error, message] = Array.isArray(row)
        ? row.map(String)
        : [];
      const suffix = error && error !== "null" ? ` error=${error}` : "";
      console.log(`${outcome} ${ms}ms ${message}${suffix}`);
    }
  } else {
    console.log(describe(query));
  }
} else if (values.traces) {
  console.log(
    "# --traces reads the local Explorer only; for a Preview use the cloudflare-api MCP server",
  );
}

console.log(
  `${failures === 0 ? "PASS" : "FAIL"}: ${failures} failing check(s)`,
);
process.exitCode = failures === 0 ? 0 : 1;
