import { readdirSync } from "node:fs";
import path from "node:path";

import { object, readJson } from "./json.mjs";

const APPS_DIR = "apps";

/**
 * @typedef {object} App
 * @property {string} name Npm name, and the `pnpm --filter` selector
 * @property {string} dir Directory name under `apps/`
 * @property {string} version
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

  const { deployOrder, role, healthPath } = object(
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

  return { name, dir, version, deployOrder, role, healthPath };
}

/**
 * Every deployable app under `apps/`, in promote order.
 *
 * @returns {App[]}
 */
export function readApps() {
  const apps = readdirSync(APPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => readApp(entry.name));

  if (apps.length === 0) {
    throw new Error(`No apps found under ${APPS_DIR}/`);
  }

  const sorted = apps.toSorted((a, b) => a.deployOrder - b.deployOrder);
  let previous;
  for (const app of sorted) {
    if (previous?.deployOrder === app.deployOrder) {
      throw new Error(
        `Apps ${previous.name} and ${app.name} share monorepo.deployOrder ` +
          `${app.deployOrder} in ${APPS_DIR}/. Promote order must be total - give each ` +
          "app its own position (callees before their callers).",
      );
    }
    previous = app;
  }

  const gateways = sorted.filter((app) => app.role === "http-gateway");
  if (gateways.length > 1) {
    throw new Error(
      `Apps ${gateways.map((app) => app.name).join(", ")} all declare monorepo.role ` +
        '"http-gateway". CD and Previews address the gateway by role, so exactly one app may hold it.',
    );
  }
  return sorted;
}
