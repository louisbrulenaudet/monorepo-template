import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { execWithInput } from "../codex/exec.mjs";

import { root } from "../codex/paths.mjs";
import { inventory, inject } from "../codex/rules.mjs";

const scratch = mkdtempSync(join(tmpdir(), "codex-test-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const repo = join(scratch, "repo");
const env = {
  ...process.env,
  TMPDIR: scratch,
  PATH: [scratch, process.env["PATH"]].filter(Boolean).join(":"),
};
for (const dir of [
  "hooks/codex",
  "hooks/lib",
  "hooks/security",
  "hooks/quality",
  ".claude/rules",
]) {
  cpSync(join(root, dir), join(repo, dir), { recursive: true });
}
const worker = "apps/worker-api";
const route = "src/routes/test file.ts";
mkdirSync(join(repo, worker, "src/routes"), { recursive: true });
cpSync(join(root, worker, "AGENTS.md"), join(repo, worker, "AGENTS.md"));
writeFileSync(join(repo, worker, route), "");
symlinkSync(scratch, join(repo, "outside"));
const runner = join(repo, "hooks/codex/run.mjs");
// Context tests share one module. Concurrency and the stop gate need real processes.
const previousTmp = process.env["TMPDIR"];
process.env["TMPDIR"] = scratch;
after(() => {
  if (previousTmp === undefined) {
    delete process.env["TMPDIR"];
  } else {
    process.env["TMPDIR"] = previousTmp;
  }
});
const fixture = /** @type {typeof import("../codex/events.mjs")} */ (
  await import(pathToFileURL(join(repo, "hooks/codex/events.mjs")).href)
);
const base = { cwd: repo, session_id: "one", transcript_path: "main" };
const start = { hook_event_name: "SessionStart", source: "startup" };
const bash = {
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: `cd ${worker} && cat "${route}"` },
};

/** @param {object} event */
function hook(event) {
  return fixture.handleEvent(JSON.stringify({ ...base, ...event }));
}

/** @param {object} event */
function cli(event) {
  return execWithInput(process.execPath, [runner], {
    cwd: repo,
    env,
    input: JSON.stringify({ ...base, ...event }),
  });
}

/** @param {object} event */
async function ok(event, invoke = hook) {
  const { status, stdout, stderr } = await invoke(event);
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stdout, /systemMessage/u);
  return stdout;
}

/** @param {string} body */
function patch(body) {
  return {
    hook_event_name: "PreToolUse",
    tool_name: "apply_patch",
    tool_input: { command: "*** Begin Patch\n" + body + "\n*** End Patch" },
  };
}

void test("all rule headers match concrete examples, including hidden directories", () => {
  const rules = inventory();
  /** @type {Map<string,string>} */
  const initial = new Map();
  inject([], initial, "startup");
  assert.equal(rules.filter((rule) => !rule.paths.length).length, 4);
  assert.ok(rules.length >= 34);
  for (const rule of rules) {
    for (const pattern of rule.paths) {
      const file = pattern
        .replaceAll(":dot:", ".")
        .replaceAll(/\{([^,}]+),[^}]+\}/gu, "$1")
        .replaceAll("**/", "")
        .replaceAll("**", "file.ts")
        .replaceAll("*", "sample");
      const state = new Map(initial);
      const text = inject([file], state, "");
      assert.ok(text.includes(rule.id), `${file} must select ${rule.id}`);
    }
  }
  assert.match(
    inject([".changeset/demo.md"], new Map(), ""),
    /markdown-style\.md/u,
  );
});

void test("lifecycle restores active instructions, invalidates edits and isolates transcripts", async () => {
  assert.match(await ok(start), /guardrails\.md/u);
  assert.match(await ok(bash), /hono-gateway\.md/u);
  assert.equal(await ok(bash), "");
  assert.match(
    await ok({ ...bash, transcript_path: "child" }),
    /worker-api\/AGENTS.md/u,
  );
  assert.match(
    await ok({ hook_event_name: "SubagentStart", agent_id: "child" }),
    /simplicity\.md/u,
  );
  assert.equal(await ok(bash), "");
  appendFileSync(
    join(repo, ".claude/rules/backend/hono-gateway.md"),
    "\nChanged rule\n",
  );
  assert.match(
    await ok({
      ...bash,
      cwd: join(repo, worker),
      tool_input: { command: `head -n 1 '${route}'` },
    }),
    /Changed rule/u,
  );
  /** @param {string} source */
  async function restore(source) {
    const restored = await ok({ ...start, source });
    assert.match(restored, /guardrails\.md/u);
    assert.match(restored, /Changed rule/u);
    assert.ok(Buffer.byteLength(restored) <= 35000);
    await ok(bash);
    assert.equal(await ok(bash), "");
  }
  await restore("compact");
  await restore("compact");
  await restore("resume");
  /** @param {string} source */
  async function resetSession(source) {
    assert.doesNotMatch(await ok({ ...start, source }), /hono-gateway/u);
    assert.match(await ok(bash), /hono-gateway/u);
  }
  await resetSession("fork");
  await resetSession("clear");
  await ok({ hook_event_name: "SessionEnd" });
  assert.equal(
    readdirSync(scratch).filter((n) => n.startsWith("codex-rules-")).length,
    0,
  );
});

void test("only whole documents fit the budget and overflow remains eligible", () => {
  /** @type {Map<string,string>} */
  const state = new Map();
  const files = [
    "apps/front-app/src/routes/a.tsx",
    "apps/worker-api/src/routes/b.ts",
    ".github/workflows/release.yml",
  ];
  const first = inject(files, state, "startup");
  assert.ok(Buffer.byteLength(first) <= 32768);
  assert.match(first, /context limit/u);
  assert.ok(inject(files, state, "").length > 0);
  assert.match(
    inject(["packages/dtos-common/src/index.ts"], state, ""),
    /dtos-common\/AGENTS\.md/u,
  );
  assert.match(inject([], state, "compact"), /dtos-common\/AGENTS\.md/u);
  const known = state.size;
  inject([], state, "compact");
  assert.equal(state.size, known);
  assert.ok([...state.values()].includes(""));
});

void test("prompt anticipates paths, first direct edit requires reassessment", async () => {
  await ok(start);
  assert.match(
    await ok({
      hook_event_name: "UserPromptSubmit",
      prompt: "Inspect @apps/front-app/src/routes/a.tsx",
      permission_mode: "plan",
    }),
    /tanstack-router/u,
  );
  const event = patch(
    "*** Update File: apps/worker-api/src/routes/old.ts\n*** Move to: apps/worker-api/src/routes/new.ts\n@@\n-old\n+new\n*** Delete File: old.ts\n*** Add File: other.ts\n+test",
  );
  const reply = await ok(event);
  assert.match(reply, /"permissionDecision":"deny"/u);
  assert.match(reply, /hono-gateway\.md/u);
  assert.equal(await ok(event), "");
});

void test("guard every path and additions only, without leaking content", async () => {
  await ok(start);
  const token = "ghp_" + "x".repeat(38);
  const leak = await cli(patch("*** Add File: normal.ts\n+" + token));
  assert.equal(leak.status, 2);
  assert.ok(!(leak.stdout + leak.stderr).includes(token));
  await Promise.all(
    [
      "*** Delete File: CHANGELOG.md",
      "*** Delete File: PNPM-LOCK.YAML",
      "*** Add File: cert.pem",
      "*** Add File: a/.ENV",
      "*** Add File: secrets.json",
      "*** Update File: a.ts\n*** Move to: build/file.ts",
      "*** Delete File: ../file",
      "*** Add File: outside/file.ts",
      "*** Add File: apps/foo/.env",
      "*** Add File: demo\n+ok\n*** Update File: x/routeTree.gen.ts",
      "*** Add File: demo\n+ok\n*** Update File: x/.cloudflare/types/index.d.ts",
      "garbage",
    ].map(async (body) => {
      const result = await hook(patch(body));
      assert.equal(result.status, 2);
    }),
  );
  assert.equal(
    (await cli({ ...bash, tool_name: "apply_patch", tool_input: {} })).status,
    2,
  );
  assert.equal(
    await ok(patch("*** Update File: normal.ts\n@@\n-" + token + "\n+removed")),
    "",
  );
  assert.equal(
    await ok({
      ...bash,
      tool_input: { command: "echo $(touch unsafe) && cat outside/nope" },
    }),
    "",
  );
  assert.ok(!readdirSync(repo).includes("unsafe"));
});

void test("compaction without a transcript restores the latest turn", async () => {
  const event = {
    ...bash,
    transcript_path: null,
    session_id: "anonymous",
    turn_id: "unique",
  };
  await ok({
    ...start,
    transcript_path: null,
    session_id: "anonymous",
    turn_id: "unique",
  });
  assert.match(await ok(event), /hono-gateway/u);
  const reply = await ok({
    ...start,
    session_id: "anonymous",
    source: "compact",
    transcript_path: null,
  });
  assert.match(reply, /hono-gateway/u);
  assert.match(await ok({ ...event, turn_id: "next" }), /worker-api/u);
  // The first read can defer scoped rules past the 32 KiB context budget.
  await ok({ ...event, turn_id: "next" });
  const folder =
    "codex-rules-" +
    hash("sha256", realpathSync(repo) + "\0" + event.session_id);
  const db = new DatabaseSync(join(scratch, folder, "context.sqlite"), {
    readOnly: true,
  });
  try {
    assert.equal(
      db.prepare("SELECT DISTINCT context FROM rules").all().length,
      1,
    );
    const version = db.prepare("PRAGMA data_version");
    const before = version.get();
    assert.equal(await ok({ ...event, turn_id: "next" }), "");
    assert.deepEqual(version.get(), before);
  } finally {
    db.close();
  }
});

void test("simultaneous events deliver new rules once", async () => {
  await ok({ ...start, session_id: "parallel" });
  const replies = await Promise.all(
    Array.from({ length: 5 }, () =>
      ok({ ...bash, session_id: "parallel" }, cli),
    ),
  );
  assert.equal(
    replies.filter(
      (result) =>
        typeof result === "string" && result.includes("hono-gateway.md"),
    ).length,
    1,
  );
  assert.equal(replies.filter((result) => result !== "").length, 1);
});

void test("skip unchanged turns, plan mode and retries with a fake failing pnpm", async () => {
  execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "ignore" });
  mkdirSync(join(repo, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(repo, "node_modules/.bin/turbo"), "", { mode: 0o700 });
  const counter = join(scratch, "calls");
  writeFileSync(
    join(scratch, "pnpm"),
    '#!/bin/sh\nprintf x >> "$TMPDIR/calls"\necho "src/index.ts(4,8): error TS2322: private text" >&2\nexit 1\n',
    { mode: 0o700 },
  );
  const stop = { hook_event_name: "Stop" };
  await ok({ hook_event_name: "UserPromptSubmit", prompt: "inspect" }, cli);
  assert.equal(await ok(stop, cli), "");
  appendFileSync(join(repo, worker, route), "edit");
  assert.equal(await ok({ ...stop, permission_mode: "plan" }, cli), "");
  const failure = await ok(stop, cli);
  assert.match(failure, /"decision":"block"/u);
  assert.match(failure, /src\/index\.ts\(4,8\)/u);
  assert.match(failure, /TS2322/u);
  assert.doesNotMatch(failure, /private text/u);
  assert.equal(await ok(stop, cli), "");
  appendFileSync(join(repo, worker, route), "retry");
  assert.equal(await ok({ ...stop, stop_hook_active: true }, cli), "");
  writeFileSync(
    join(scratch, "git"),
    '#!/bin/sh\nif [ "$1" = ls-files ]; then echo unmerged; fi\n',
    { mode: 0o700 },
  );
  assert.equal(await ok(stop, cli), "");
  assert.equal(readFileSync(counter, "utf8"), "xxx");
});

void test("block release forms without executing any commands", async () => {
  await Promise.all(
    [
      "pnpm --filter=worker-api exec cf deploy",
      "pnpm exec cf workers secrets update",
      "pnpm turbo run deploy",
      "pnpm --filter worker-api run upload",
      "pnpm changeset version",
    ].map(async (command) => {
      assert.equal(
        (await hook({ ...bash, tool_input: { command } })).status,
        2,
      );
    }),
  );
  await Promise.all(
    [
      "pnpm run ci:agent",
      "pnpm turbo run deploy:check",
      "pnpm --filter=worker-api exec cf deploy --dry-run",
      "echo 'pnpm exec cf workers secrets update'",
    ].map(async (command) => {
      assert.equal(await ok({ ...bash, tool_input: { command } }), "");
    }),
  );
});
