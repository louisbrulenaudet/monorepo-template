import { hash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { matchesGlob, resolve } from "node:path";
import { localPath, root } from "./paths.mjs";

const budget = 32 * 1024;
const rules = ".claude/rules";
const guidePattern = /^(?:(?:apps|packages)\/[\w.-]+|hooks)\/AGENTS\.md$/u;

// Node globstars skip dot directories. Encode a leading dot on both sides.
/** @param {string} path */
function visible(path) {
  return path.replaceAll(/(^|\/)\./gu, "$1:dot:");
}

/** @param {string} id */
function rule(id) {
  const text = readFileSync(resolve(root, id), "utf8").replaceAll("\r\n", "\n");
  if (!text.startsWith("---\n")) {
    return { id, paths: [], body: text };
  }
  const end = text.indexOf("\n---\n", 3);
  if (end < 0) {
    throw new Error("invalid frontmatter");
  }
  const header = text.slice(4, end);
  if (!header) {
    return { id, paths: [], body: text.slice(end + 5) };
  }
  const [key, ...lines] = header.split("\n");
  if (key !== "paths:" || !lines.length) {
    throw new Error("unsupported rule frontmatter");
  }
  const paths = lines.map((line) => {
    const item = /^  - "([^"]+)"$/u.exec(line);
    if (!item?.[1]) {
      throw new Error("unsupported glob");
    }
    return visible(item[1]);
  });
  return { id, paths, body: text.slice(end + 5) };
}

export function inventory() {
  if (!localPath(root, rules)) {
    throw new Error("invalid rules folder");
  }
  return readdirSync(resolve(root, rules), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((file) => file.isFile() && file.name.endsWith(".md"))
    .map((file) => localPath(root, resolve(file.parentPath, file.name)))
    .filter((id) => id !== undefined)
    .toSorted((a, b) => a.localeCompare(b))
    .map(rule);
}

/**
 * @param {string[]} files
 * @param {string[]} recent
 */
function select(files, recent) {
  const all = inventory();
  /** @type {Map<string,string>} */
  const candidates = new Map();
  for (const { id, paths, body } of all) {
    if (!paths.length) {
      candidates.set(id, body);
    }
  }
  const base = new Map(candidates);
  const guides = new Set(recent.filter((id) => guidePattern.test(id)));
  for (const file of files) {
    const [top, workspace] = file.split("/");
    const folder = top === "hooks" ? top : `${top}/${workspace}`;
    const guide = `${folder}/AGENTS.md`;
    if (guidePattern.test(guide)) {
      guides.add(guide);
    }
  }
  for (const id of guides) {
    const path = resolve(root, id);
    if (
      localPath(root, id) &&
      lstatSync(path, { throwIfNoEntry: false })?.isFile()
    ) {
      candidates.set(id, readFileSync(path, "utf8"));
    }
  }
  const names = files.map(visible);
  for (const { id, paths, body } of all) {
    if (
      recent.includes(id) ||
      paths.some((pattern) => names.some((name) => matchesGlob(name, pattern)))
    ) {
      candidates.set(id, body);
    }
  }
  for (const id of recent) {
    const body = candidates.get(id);
    if (body) {
      base.set(id, body);
    }
  }
  return new Map([...base, ...candidates]);
}

/**
 * @param {string[]} files
 * @param {Map<string,string>} state
 * @param {string | undefined} source
 */
export function inject(files, state, source) {
  const restore = source === "compact" || source === "resume";
  const recent = restore ? [...state.keys()].toReversed() : [];
  if (source) {
    state.clear();
  }
  const candidates = select(files, recent);
  const room =
    budget -
    64 -
    [...candidates.keys()].reduce(
      (bytes, id) => bytes + Buffer.byteLength(id) + 2,
      0,
    );
  let context = "";
  const pending = [];
  /** @type {Map<string,string>} */
  const active = new Map();
  for (const [id, body] of candidates) {
    const fingerprint = hash("sha256", body);
    if (state.get(id) !== fingerprint) {
      const section = `\n[${id}]\n${body.trim()}\n`;
      if (Buffer.byteLength(context + section) > room) {
        pending.push(id);
        state.set(id, "");
        continue;
      }
      context += section;
    }
    state.delete(id);
    active.set(id, fingerprint);
  }
  if (pending.length) {
    context += "\nRead before editing (context limit): " + pending.join(", ");
  }
  if (Buffer.byteLength(context) > budget) {
    throw new Error("oversized rule index");
  }
  for (const [id, digest] of [...active].toReversed()) {
    state.set(id, digest);
  }
  return context;
}
