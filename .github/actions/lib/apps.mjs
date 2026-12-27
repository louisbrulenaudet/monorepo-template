import { readdirSync } from "node:fs";
import path from "node:path";

import { object, readJson } from "./json.mjs";

const APPS_DIR = "apps";

/**
 * @typedef {object} App
 * @property {string} name Npm name, and the `pnpm --filter` selector
 * @property {string} dir Directory name under `apps/`
 * @property {string} version
 * @property {number} devPort
 * @property {number} deployOrder `monorepo.deployOrder`; lower promotes first
 * @property {string} role `monorepo.role`; `http-gateway` marks the app CD
 *   smokes
 * @property {string | null} healthPath `monorepo.healthPath`; public probe
 *   path, or null for no public surface
 */

/**
 * @param {string} dir Directory name under `apps/`
 * @returns {App}
 */
function readApp(dir) {
  const manifestPath = path.join(APPS_DIR, dir, "package.json");
  const { name, version, monorepo } = object(
    readJson(manifestPath),
    manifestPath,
  );
  if (typeof name !== "string" || typeof version !== "string") {
    throw new Error(`Missing string name/version in ${manifestPath}`);
  }

  const { deployOrder, role, healthPath, devPort } = object(
    monorepo,
    `${manifestPath} monorepo`,
  );
  if (typeof deployOrder !== "number" || !Number.isInteger(deployOrder)) {
    throw new Error(
      `Missing integer monorepo.deployOrder in ${manifestPath}. Every app declares ` +
        "where it sits in the production promote order (callees before their callers).",
    );
  }

  if (typeof role !== "string" || role === "") {
    throw new Error(`Missing string monorepo.role in ${manifestPath}`);
  }

  if (healthPath === null && (role === "http-gateway" || role === "frontend")) {
    throw new Error(
      `The ${role} in ${manifestPath} needs a public monorepo.healthPath.`,
    );
  }
  if (
    healthPath !== null &&
    (typeof healthPath !== "string" || !healthPath.startsWith("/"))
  ) {
    throw new Error(
      `Missing monorepo.healthPath in ${manifestPath}. Declare the public probe path ` +
        '(e.g. "/api/v1/health"), or null when the app has no public HTTP surface. ' +
        "An app that never declares one ships to production unverified.",
    );
  }

  if (
    typeof devPort !== "number" ||
    !Number.isInteger(devPort) ||
    devPort < 1 ||
    devPort > 65535
  ) {
    throw new Error(
      `Invalid monorepo.devPort in ${manifestPath}. Use an integer from 1 to 65535.`,
    );
  }

  return { name, dir, version, devPort, deployOrder, role, healthPath };
}

/**
 * Every deployable app under `apps/`, in promote order.
 *
 * @returns {App[]}
 */
export function readApps() {
  const apps = readdirSync(APPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readApp(entry.name))
    .toSorted((a, b) => a.deployOrder - b.deployOrder);

  for (const field of /** @type {const} */ (["deployOrder", "devPort"])) {
    const seen = new Map();
    for (const app of apps) {
      const value = app[field];
      if (seen.has(value)) {
        throw new Error(
          `Apps ${seen.get(value)} and ${app.name} share monorepo.${field} ${value}.`,
        );
      }
      seen.set(value, app.name);
    }
  }

  const [gateway, secondGateway] = apps.filter(
    (app) => app.role === "http-gateway",
  );
  if (!gateway || secondGateway) {
    throw new Error(`Expected exactly one http-gateway under ${APPS_DIR}/.`);
  }
  const frontend = apps.find((app) => app.role === "frontend");
  if (frontend && frontend.deployOrder < gateway.deployOrder) {
    throw new Error(
      `Set monorepo.deployOrder so the http-gateway deploys before ${frontend.name}.`,
    );
  }
  return apps;
}
