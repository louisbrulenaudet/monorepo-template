import { execFileSync, spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { readApps } from "../lib/apps.mjs";
import { array, object, readJson } from "../lib/json.mjs";

export const BASE_REF = "origin/main";
export const BUMPS = /** @type {const} */ (["none", "patch", "minor", "major"]);
export const MAX_TITLE_LENGTH = 100;

const WORKSPACE_FILE = "pnpm-workspace.yaml";
const ENTRY =
  /^(?<indent> *)(?<key>'[^']+'|"[^"]+"|[^\s'"#-][^:]*):(?:\s+(?<value>[^#]*?))?\s*(?:#.*)?$/;
const QUOTES = /^['"]|['"]$/g;
const HEADING = /^\s*#{1,6}\s/m;
const RULE = "rule ops/changesets";
// Rename detection reads blobs the blob:none checkout cannot fetch (rule ops/release).
const NO_RENAMES_ENV = {
  ...process.env,
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "diff.renames",
  GIT_CONFIG_VALUE_0: "false",
};

/**
 * @typedef {object} Bump
 * @property {string} name
 * @property {string | undefined} from Catalog specifier at the merge base
 * @property {string | undefined} to Catalog specifier in the working tree
 */

/**
 * @typedef {object} Changeset
 * @property {string} id
 * @property {string} summary
 * @property {{ name: string; type: (typeof BUMPS)[number] }[]} releases
 */

/**
 * @typedef {object} Diagnostic
 * @property {string} file
 * @property {string} rule
 * @property {string} message
 * @property {string} help
 */

/**
 * @typedef {object} ChangesetCheck
 * @property {{ changesets: Changeset[] } | undefined} plan Undefined when
 *   `changeset status` exited non-zero
 * @property {boolean} missing It exited non-zero and no changeset changed
 * @property {Diagnostic[]} errors
 * @property {Diagnostic[]} warnings
 */

/**
 * @param {string[]} args
 * @returns {string}
 */
export function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    env: NO_RENAMES_ENV,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/**
 * @param {string} text `pnpm-workspace.yaml` contents
 * @returns {Map<string, Map<string, string>>} Catalog name (`default` for
 *   `catalog:`) → package → specifier
 */
function parseCatalogs(text) {
  /** @type {Map<string, Map<string, string>>} */
  const catalogs = new Map();
  /** @type {(catalog: string, name: string, specifier: string) => void} */
  const set = (catalog, name, specifier) => {
    let entries = catalogs.get(catalog);
    if (!entries) {
      entries = new Map();
      catalogs.set(catalog, entries);
    }
    entries.set(name, specifier);
  };

  let section;
  let named;
  for (const line of text.split("\n")) {
    const match = ENTRY.exec(line);
    if (!match?.groups) {
      continue;
    }
    const { indent, key: rawKey, value = "" } = match.groups;
    if (indent === undefined || rawKey === undefined) {
      throw new Error(`Invalid catalog entry in ${WORKSPACE_FILE}`);
    }
    const key = rawKey.trim().replace(QUOTES, "");
    const specifier = value.replace(QUOTES, "");

    if (indent.length === 0) {
      section = key;
    } else if (section === "catalog" && indent.length === 2) {
      set("default", key, specifier);
    } else if (section === "catalogs" && indent.length === 2) {
      named = key;
    } else if (section === "catalogs" && indent.length === 4 && named) {
      set(named, key, specifier);
    }
  }
  return catalogs;
}

/**
 * @param {string} commit
 * @returns {Promise<string>}
 */
async function readWorkspaceAt(commit) {
  const {
    GITHUB_ACTIONS,
    GITHUB_API_URL = "https://api.github.com",
    GITHUB_REPOSITORY,
    GITHUB_TOKEN,
  } = process.env;
  if (GITHUB_ACTIONS !== "true") {
    return git(["show", `${commit}:${WORKSPACE_FILE}`]);
  }
  if (!GITHUB_REPOSITORY || !GITHUB_TOKEN) {
    throw new Error(
      `GITHUB_REPOSITORY and GITHUB_TOKEN are required to read ${WORKSPACE_FILE} at ${commit}`,
    );
  }
  const response = await fetch(
    `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/contents/${WORKSPACE_FILE}?ref=${commit}`,
    {
      headers: {
        accept: "application/vnd.github.raw+json",
        authorization: `Bearer ${GITHUB_TOKEN}`,
        "x-github-api-version": "2022-11-28",
      },
    },
  );
  if (!response.ok) {
    throw new Error(
      `Reading ${WORKSPACE_FILE} at ${commit} failed: HTTP ${response.status}`,
    );
  }
  return response.text();
}

/** @typedef {[string, string][]} Dependencies Name and specifier pairs */

/** @param {string} file */
function readDependencies(file) {
  const { name, dependencies = {} } = object(readJson(file), file);
  if (typeof name !== "string") {
    throw new Error(`Missing package name in ${file}`);
  }
  /** @type {Dependencies} */
  const specs = [];
  for (const [dependency, specifier] of Object.entries(
    object(dependencies, `${file} dependencies`),
  )) {
    if (typeof specifier !== "string") {
      throw new Error(`Invalid specifier for ${dependency} in ${file}`);
    }
    specs.push([dependency, specifier]);
  }
  return { name, dependencies: specs };
}

function readPackageDependencies() {
  /** @type {Map<string, Dependencies>} */
  const dependencies = new Map();
  for (const file of globSync("packages/*/package.json")) {
    const manifest = readDependencies(file);
    dependencies.set(manifest.name, manifest.dependencies);
  }
  return dependencies;
}

/**
 * An app's `dependencies` plus those of every `workspace:` package it bundles,
 * transitively: a bundled package's catalog bump changes the app's bytes too.
 *
 * @param {Dependencies} appDependencies
 * @param {Map<string, Dependencies>} packageDependencies
 */
function runtimeDependencies(appDependencies, packageDependencies) {
  /** @type {Dependencies} */
  const external = [];
  const seen = new Set();
  const pending = [appDependencies];
  for (const dependencies of pending) {
    for (const [name, specifier] of dependencies) {
      if (seen.has(name)) {
        continue;
      }
      seen.add(name);
      const bundled = packageDependencies.get(name);
      if (specifier.startsWith("workspace:") && bundled) {
        pending.push(bundled);
      } else {
        external.push([name, specifier]);
      }
    }
  }
  return external;
}

/**
 * @param {string} baseRef
 * @returns {Promise<Map<string, Bump[]>>} App name → its changed runtime
 *   dependencies
 */
export async function runtimeCatalogChanges(baseRef) {
  const base = git(["merge-base", baseRef, "HEAD"]).trim();
  const before = parseCatalogs(await readWorkspaceAt(base));
  const after = parseCatalogs(readFileSync(WORKSPACE_FILE, "utf8"));
  const packageDependencies = readPackageDependencies();

  /** @type {Map<string, Bump[]>} */
  const changes = new Map();
  for (const app of readApps()) {
    const manifest = readDependencies(
      path.join("apps", app.dir, "package.json"),
    );
    const bumps = [];
    for (const [name, specifier] of runtimeDependencies(
      manifest.dependencies,
      packageDependencies,
    )) {
      if (!specifier.startsWith("catalog:")) {
        continue;
      }
      const named = specifier.slice("catalog:".length);
      const catalog = named === "" ? "default" : named;
      const from = before.get(catalog)?.get(name);
      const to = after.get(catalog)?.get(name);
      if (to === undefined) {
        throw new Error(
          `${WORKSPACE_FILE} parsed without "${name}" in catalog "${catalog}", which apps/${app.dir} depends on: the catalog parser no longer matches the file.`,
        );
      }
      if (from !== to) {
        bumps.push({ name, from, to });
      }
    }
    if (bumps.length > 0) {
      changes.set(app.name, bumps);
    }
  }
  return changes;
}

/**
 * @param {unknown} entry
 * @returns {Changeset}
 */
function parseChangeset(entry) {
  const { id, summary, releases } = object(entry, "changeset");
  if (typeof id !== "string" || typeof summary !== "string") {
    throw new Error("Invalid changeset ID or summary");
  }
  return {
    id,
    summary,
    releases: array(releases, `${id} releases`).map((release) => {
      const { name, type: rawType } = object(release, id);
      const type = BUMPS.find((level) => level === rawType);
      if (typeof name !== "string" || type === undefined) {
        throw new Error(`Invalid release in ${id}`);
      }
      return { name, type };
    }),
  };
}

/** @returns {{ changesets: Changeset[] } | undefined} */
function readReleasePlan() {
  const dir = mkdtempSync(path.join(tmpdir(), "release-check-"));
  const output = path.join(dir, "status.json");
  try {
    const status = spawnSync(
      "changeset",
      ["status", `--since=${BASE_REF}`, `--output=${output}`],
      { stdio: "inherit", env: NO_RENAMES_ENV },
    );
    if (status.error) {
      throw status.error;
    }
    if (status.status !== 0) {
      return undefined;
    }
    const { changesets } = object(readJson(output), "changeset status");
    return {
      changesets: array(changesets, "changeset status").map(parseChangeset),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @returns {boolean} */
function changesetChanged() {
  const base = git(["merge-base", BASE_REF, "HEAD"]).trim();
  return (
    git([
      "diff",
      "--name-only",
      "--diff-filter=d",
      base,
      "--",
      ".changeset/*.md",
      ":(exclude).changeset/README.md",
    ]).trim() !== ""
  );
}

/** @returns {Promise<ChangesetCheck>} */
export async function checkChangesets() {
  const plan = readReleasePlan();
  if (!plan) {
    return { plan, missing: !changesetChanged(), errors: [], warnings: [] };
  }

  /** @type {Diagnostic[]} */
  const errors = [];
  /** @type {Diagnostic[]} */
  const warnings = [];
  const apps = new Set(readApps().map((app) => app.name));
  const allowMajor = process.env["CHANGESET_ALLOW_MAJOR"] === "1";

  for (const { id, summary, releases } of plan.changesets) {
    const file = `.changeset/${id}.md`;
    for (const { name, type } of releases) {
      if (!apps.has(name)) {
        errors.push({
          file,
          rule: "app-only",
          message: `"${name}" is not an app.`,
          help: `name the apps whose behavior changes; a package's entry never reaches the release notes (${RULE}).`,
        });
      }
      if (type === "major" && !allowMajor) {
        errors.push({
          file,
          rule: "major",
          message: `"${name}" is bumped major.`,
          help: `while the apps are 0.x a breaking change is minor with a **Breaking:** title; a deliberate major needs the release:major PR label, or CHANGESET_ALLOW_MAJOR=1 locally (${RULE}).`,
        });
      }
    }
    if (releases.length === 0) {
      continue;
    }
    const [title = ""] = summary.split("\n", 1);
    if (title.trim() === "" || title.length > MAX_TITLE_LENGTH) {
      errors.push({
        file,
        rule: "title",
        message: `the first line is ${title.length} characters.`,
        help: `one sentence of 1-${MAX_TITLE_LENGTH} characters naming the observable change; details go in the body (${RULE}).`,
      });
    }
    if (HEADING.test(summary)) {
      errors.push({
        file,
        rule: "heading",
        message: "the summary contains a Markdown heading.",
        help: `the body renders inside a changelog list item; use a **bold** lead-in instead (${RULE}).`,
      });
    }
  }

  if (
    plan.changesets.length === 0 &&
    process.env["CHANGESET_SKIP_RUNTIME_DEPENDENCIES"] === "1"
  ) {
    warnings.push({
      file: WORKSPACE_FILE,
      rule: "runtime-dependency",
      message:
        "not checked on a Dependabot PR without CHANGESET_BOT_TOKEN, so its runtime bumps ship without a release note.",
      help: `add a changeset by hand to record them (${RULE}).`,
    });
  } else if (plan.changesets.length === 0) {
    const changes = await runtimeCatalogChanges(BASE_REF);
    if (changes.size > 0) {
      const affected = [...changes.keys()].join(",");
      const names = [
        ...new Set([...changes.values()].flat().map((bump) => bump.name)),
      ];
      errors.push({
        file: WORKSPACE_FILE,
        rule: "runtime-dependency",
        message: `the runtime dependency bump of ${names.join(", ")} ships in ${affected}, and no changeset covers it.`,
        help: `pnpm changeset --patch ${affected} -m 'Bump …', or --empty when nothing observable changes (${RULE}).`,
      });
    }
  }

  return { plan, missing: false, errors, warnings };
}
