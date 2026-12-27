import { lstatSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { execWithInput } from "./exec.mjs";

export const root = resolve(import.meta.dirname, "../..");

/**
 * @param {string} cwd
 * @param {string} name
 */
export function localPath(cwd, name) {
  const path = relative(root, resolve(cwd, name));
  if (
    !path ||
    path === ".." ||
    path.startsWith("../") ||
    /[\r\n\0]/u.test(path)
  ) {
    return undefined;
  }
  let parent = root;
  for (const part of path.split("/")) {
    parent = resolve(parent, part);
    if (Buffer.byteLength(part) > 255) {
      return undefined;
    }
    const stat = lstatSync(parent, { throwIfNoEntry: false });
    if (!stat) {
      break;
    }
    if (stat.isSymbolicLink()) {
      return undefined;
    }
  }
  return path;
}

// Only the parser receives command text. Shell expansion would execute untrusted substitutions.
const parse = `
set -ef
. hooks/lib/parse-command.sh
segments=$(pc_segments "$(cat)")
IFS=$PC_NL
for segment in $segments; do
  pc_argv "$segment"
  printf '\\0'
done
`;

/**
 * @param {string} program
 * @param {string[]} args
 */
function releaseCommand(program, args) {
  if (!["pnpm", "turbo", "cf", "wrangler", "changeset"].includes(program)) {
    return false;
  }
  const words = [program, ...args];
  let i = 0;
  while (
    ["pnpm", "run", "exec", "turbo", "-w", "--recursive", "-r"].includes(
      words[i] ?? "",
    ) ||
    words[i]?.startsWith("--filter")
  ) {
    if (words[i] === "--filter") {
      i++;
    }
    i++;
  }
  const [tool = "", verb = "", resource] = words.slice(i);
  if (tool === "cf" || tool === "wrangler") {
    return (
      (verb === "deploy" && !words.includes("--dry-run")) ||
      ["upload", "previews", "secret", "login"].includes(verb) ||
      (verb === "workers" && resource === "secrets") ||
      (verb === "auth" && resource === "login")
    );
  }
  if (tool === "changeset") {
    return ["version", "publish", "pre", "git-tag"].includes(verb);
  }
  return [
    "preview:deploy",
    "preview:delete",
    "publish",
    "upload",
    "deploy",
  ].includes(tool);
}

/**
 * @param {string} cwd
 * @param {string} command
 */
export async function shellPaths(cwd, command) {
  const parsed = await execWithInput("sh", ["-c", parse], {
    cwd: root,
    input: command,
  });
  if (parsed.status !== 0) {
    throw new Error("shell parser failed");
  }
  /** @type {string[]} */
  const paths = [];
  let dir = cwd;
  for (const segment of parsed.stdout.split("\0")) {
    const [program, ...args] = segment.trimEnd().split("\n");
    if (!program) {
      continue;
    }
    const name = basename(program);
    if (releaseCommand(name, args)) {
      throw new Error("release");
    }
    const [destination] = args;
    if (name === "cd" && args.length === 1 && destination !== undefined) {
      dir = resolve(dir, destination);
    } else if (
      /^(cat|head|tail|less|more|bat|sed|awk|rg|grep|nl|wc|ls|stat|git|find|fd)$/u.test(
        name,
      )
    ) {
      for (const arg of args) {
        if (arg.startsWith("-")) {
          continue;
        }
        const revision = name === "git" && arg.includes(":");
        const path = revision
          ? localPath(root, arg.slice(arg.indexOf(":") + 1))
          : localPath(dir, arg);
        if (
          path &&
          (path.includes("*") ||
            lstatSync(resolve(root, path), { throwIfNoEntry: false }))
        ) {
          paths.push(path);
        }
      }
    }
  }
  return paths;
}

/**
 * @param {string} cwd
 * @param {string} prompt
 */
export function promptPaths(cwd, prompt) {
  /** @type {string[]} */
  const paths = [];
  for (const match of prompt.matchAll(
    /(?:^|[\s(@`'"])([\p{L}\p{M}\d_.$/-]+\.[\w-]+)(?=[\s),:`'"]|[.!?]?(?:\s|$))/gu,
  )) {
    if (!match[1]) {
      continue;
    }
    const path = localPath(cwd, match[1]);
    if (path) {
      paths.push(path);
    }
  }
  return paths;
}

/**
 * @param {string} script
 * @param {{ content: string } | { file_paths: string[] }} input
 */
async function guard(script, input) {
  const result = await execWithInput(
    "sh",
    [resolve(root, "hooks/security", script)],
    {
      cwd: root,
      input: JSON.stringify({ tool_input: input }),
    },
  );
  if (result.status !== 0) {
    throw new Error(script);
  }
}

/**
 * @param {string} cwd
 * @param {string} command
 */
export async function checkPatch(cwd, command) {
  const lines = command.trim().split(/\r?\n/u);
  if (lines.shift() !== "*** Begin Patch" || lines.pop() !== "*** End Patch") {
    throw new Error("invalid patch");
  }
  /** @type {Set<string>} */
  const paths = new Set();
  const added = [];
  let operation;
  for (const line of lines) {
    const header =
      /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/u.exec(line);
    if (header) {
      if (header[1] === "Move to" && operation !== "Update File") {
        throw new Error("invalid move");
      }
      operation = header[1];
      const target = header[2]?.trim();
      if (!target) {
        throw new Error("empty path");
      }
      const path = localPath(cwd, target);
      if (
        !path ||
        /(?:^|\/)(?:\.git|\.env(?:\..*)?|\.(?:dev|prod|staging)\.vars.*|.*\.(?:pem|key|p12|pfx)|id_rsa|id_ed25519|credentials\.json|secrets\.json)(?:\/|$)/iu.test(
          path,
        )
      ) {
        throw new Error("invalid path");
      }
      paths.add(path);
    } else if (
      !operation ||
      operation === "Delete File" ||
      line.includes("\0")
    ) {
      throw new Error("invalid patch body");
    } else if (line.startsWith("+")) {
      added.push(line.slice(1));
    } else if (!/^(?:@@|[ -]|\*\*\* End of File$|$)/u.test(line)) {
      throw new Error("unknown patch line");
    }
  }
  if (!paths.size) {
    throw new Error("missing patch targets");
  }
  const targets = [...paths];
  await Promise.all([
    guard("guard-generated-files.sh", { file_paths: targets }),
    added.length &&
      guard("guard-secret-content.sh", { content: added.join("\n") }),
  ]);
  return targets;
}
