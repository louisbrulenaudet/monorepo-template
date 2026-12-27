import { hash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execWithInput } from "./exec.mjs";
import { checkPatch, promptPaths, root, shellPaths } from "./paths.mjs";
import { inject } from "./rules.mjs";

/**
 * @param {unknown} obj
 * @param {string} key
 * @returns {unknown}
 */
function field(obj, key) {
  return obj && typeof obj === "object" ? Reflect.get(obj, key) : undefined;
}

/** @param {unknown} value */
function string(value) {
  return typeof value === "string" ? value : "";
}

/** @param {string} input */
function parseEvent(input) {
  const raw = /** @type {unknown} */ (JSON.parse(input));
  return {
    hook_event_name: string(field(raw, "hook_event_name")),
    session_id: string(field(raw, "session_id")),
    cwd: string(field(raw, "cwd")),
    source: string(field(raw, "source")),
    transcript_path: string(field(raw, "transcript_path")),
    turn_id: string(field(raw, "turn_id")),
    agent_id: string(field(raw, "agent_id")),
    permission_mode: string(field(raw, "permission_mode")),
    stop_hook_active: field(raw, "stop_hook_active") === true,
    tool_name: string(field(raw, "tool_name")),
    command: string(field(field(raw, "tool_input"), "command")),
    prompt: string(field(raw, "prompt")),
  };
}

/** @param {string} id */
function sessionFolder(id) {
  if (!id) {
    throw new Error("missing session");
  }
  const folder = join(
    tmpdir(),
    "codex-rules-" + hash("sha256", root + "\0" + id),
  );
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stat = lstatSync(folder);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  ) {
    throw new Error("unsafe state directory");
  }
  return folder;
}

/**
 * @param {ReturnType<typeof parseEvent>} event
 * @param {string} folder
 * @param {string[]} files
 */
function contextFor(event, folder, files) {
  if (event.hook_event_name === "SubagentStart") {
    return inject([], new Map(), event.source);
  }
  // Subagents share session_id. Treat the transcript path as an opaque identity, never read it.
  const identity = event.transcript_path || event.agent_id;
  let key = identity
    ? hash("sha256", identity)
    : "turn:" + hash("sha256", event.turn_id);
  const db = new DatabaseSync(join(folder, "context.sqlite"), {
    timeout: 2000,
  });
  try {
    db.exec(
      "BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS rules(context TEXT, id TEXT, digest TEXT, PRIMARY KEY(context,id))",
    );
    // Compact events can omit both transcript_path and turn_id.
    if (
      !identity &&
      (event.source === "compact" || event.source === "resume")
    ) {
      const row = db
        .prepare(
          "SELECT context FROM rules WHERE context LIKE 'turn:%' ORDER BY rowid DESC LIMIT 1",
        )
        .get();
      const context = row?.["context"];
      if (typeof context === "string") {
        key = context;
      }
    }
    /** @type {Map<string,string>} */
    const state = new Map();
    const rows = db
      .prepare("SELECT id,digest FROM rules WHERE context=? ORDER BY rowid")
      .all(key);
    for (const { id, digest } of rows) {
      if (typeof id === "string" && typeof digest === "string") {
        state.set(id, digest);
      }
    }
    const context = inject(files, state, event.source);
    // Order determines which documents survive a compaction.
    const entries = state.entries();
    const unchanged =
      rows.length === state.size &&
      rows.every(({ id, digest }) => {
        const entry = entries.next().value;
        return entry !== undefined && entry[0] === id && entry[1] === digest;
      });
    if (!unchanged) {
      // Only the latest anonymous turn can be recovered without a transcript.
      if (!identity) {
        db.exec("DELETE FROM rules WHERE context LIKE 'turn:%'");
      } else {
        db.prepare("DELETE FROM rules WHERE context=?").run(key);
      }
      const insert = db.prepare("INSERT INTO rules VALUES(?,?,?)");
      for (const [id, digest] of state) {
        insert.run(key, id, digest);
      }
    }
    db.exec("COMMIT");
    return context;
  } finally {
    db.close();
  }
}

/**
 * @param {ReturnType<typeof parseEvent>} event
 * @param {string} folder
 */
async function gate(event, folder) {
  if (event.permission_mode === "plan" || event.stop_hook_active) {
    return undefined;
  }
  const result = await execWithInput("sh", ["hooks/quality/stop-gate.sh"], {
    cwd: root,
    env: { ...process.env, CODEX_GATE_DIR: folder, SKIP_ENV_FILES: "1" },
    input: JSON.stringify({ hook_event_name: event.hook_event_name }),
  });
  if (result.status === 2) {
    return {
      decision: "block",
      reason: `Fast checks failed. Run pnpm run check and pnpm turbo run check-types --affected for diagnostics. Fix only your own changes or report the unrelated failure.`,
    };
  }
  if (result.status !== 0) {
    return { systemMessage: "Codex could not run the fast checks." };
  }
  return undefined;
}

/** @param {ReturnType<typeof parseEvent>} event */
async function run(event) {
  const name = event.hook_event_name;
  if (
    !name ||
    (name === "PreToolUse" &&
      (!event.command || !["Bash", "apply_patch"].includes(event.tool_name)))
  ) {
    throw new Error("invalid event");
  }
  const folder = sessionFolder(event.session_id);
  if (name === "SessionEnd") {
    rmSync(folder, { recursive: true });
    return undefined;
  }
  if (name === "Stop") {
    return gate(event, folder);
  }
  const cwd = realpathSync(event.cwd);
  /** @type {string[]} */
  let files = [];
  if (name === "UserPromptSubmit") {
    await gate(event, folder);
    files = promptPaths(cwd, event.prompt);
  }
  if (name === "PreToolUse") {
    const { command } = event;
    files =
      event.tool_name === "apply_patch"
        ? await checkPatch(cwd, command)
        : await shellPaths(cwd, command);
    if (!files.length) {
      return undefined;
    }
  }
  const context = contextFor(event, folder, files);
  if (!context) {
    return undefined;
  }
  const output = { hookEventName: name, additionalContext: context };
  if (event.tool_name === "apply_patch") {
    return {
      hookSpecificOutput: {
        ...output,
        permissionDecision: "deny",
        permissionDecisionReason:
          "New repository instructions apply. Read the supplied rules, reassess and resubmit the patch. If context is missing, inspect the matching .claude/rules files and workspace AGENTS.md first.",
      },
    };
  }
  return { hookSpecificOutput: output };
}

/** @param {string} input */
export async function handleEvent(input) {
  /** @type {ReturnType<typeof parseEvent> | undefined} */
  let event;
  try {
    event = parseEvent(input);
    const result = await run(event);
    return {
      status: 0,
      stdout: result ? JSON.stringify(result) + "\n" : "",
      stderr: "",
    };
  } catch (error) {
    if (field(error, "message") === "release") {
      return blocked(
        "publication and Cloudflare account changes belong to the operator.",
      );
    } else if (
      !event?.hook_event_name ||
      (event.hook_event_name === "PreToolUse" && event.tool_name !== "Bash")
    ) {
      const reason =
        field(error, "message") === "guard-generated-files.sh"
          ? "Generated file or unavailable path guard."
          : field(error, "message") === "guard-secret-content.sh"
            ? "Possible credential or unavailable content guard."
            : "Cannot validate the patch, its targets or applicable rules.";
      return blocked(reason);
    }
    return {
      status: 0,
      stdout: JSON.stringify({
        systemMessage:
          "Codex hook failed. Read the applicable repository instructions and verify changes manually.",
      }),
      stderr: "",
    };
  }
}

/** @param {string} reason */
function blocked(reason) {
  return { status: 2, stdout: "", stderr: `Blocked: ${reason}\n` };
}
