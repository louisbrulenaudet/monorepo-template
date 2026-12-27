#!/usr/bin/env sh

set -u

INPUT=$(cat 2>/dev/null || true)
ROOT="${CURSOR_PROJECT_DIR:-${CLAUDE_PROJECT_DIR:-.}}"

command -v jq >/dev/null 2>&1 || exit 0
cd "$ROOT" 2>/dev/null || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0

field() {
  printf '%s' "$INPUT" | jq -r "$1" 2>/dev/null
}

# One enforced retry per turn: Claude sets stop_hook_active on the stop that
# follows a block, Cursor counts its follow-ups in loop_count.
[ "$(field '.stop_hook_active // false')" = "true" ] && exit 0
LOOPS=$(field '.loop_count // 0')
[ "${LOOPS:-0}" -gt 0 ] 2>/dev/null && exit 0

if [ -n "${CODEX_GATE_DIR:-}" ]; then
  umask 077
  [ -z "$(git ls-files -u)" ] || exit 0
else
  [ -z "$(git status --porcelain 2>/dev/null)" ] && exit 0
fi
# A checkout that was never installed has nothing to run the gate with; the
# SessionStart hook already tells the agent to install.
[ -x node_modules/.bin/turbo ] || exit 0

UNTRACKED=$(git ls-files --others --exclude-standard -- . ':(exclude).env*' ':(exclude)**/.env*' 2>/dev/null)
FINGERPRINT=$({
  git diff HEAD --no-ext-diff --binary -- . ':(exclude).env*' ':(exclude)**/.env*' 2>/dev/null
  printf '%s\n' "$UNTRACKED"
  [ -n "$UNTRACKED" ] && printf '%s\n' "$UNTRACKED" | git hash-object --stdin-paths 2>/dev/null
} | shasum -a 256 | cut -d ' ' -f 1)

# Keyed on the tree state, pass or fail: an unchanged failing tree - often the
# user's own uncommitted work - is reported once, not on every later turn.
SESSION=$(field '.session_id // .conversation_id // "default"')
SESSION=$(printf '%s' "$SESSION" | tr -c 'A-Za-z0-9_-' '_')
STATE="${TMPDIR:-/tmp}/claude-stop-gate-${SESSION}"
LOG="$STATE.log"
if [ -n "${CODEX_GATE_DIR:-}" ]; then
  STATE="$CODEX_GATE_DIR/checked"
  BASE="$CODEX_GATE_DIR/before"
  if [ "$(field '.hook_event_name')" = UserPromptSubmit ]; then
    printf '%s\n' "$FINGERPRINT" >"$BASE"
    exit 0
  fi
  [ -r "$BASE" ] || exit 0
  [ "$(cat "$BASE")" = "$FINGERPRINT" ] && exit 0
fi
[ "$(cat "$STATE" 2>/dev/null)" = "$FINGERPRINT" ] && exit 0

export NO_COLOR=1 FORCE_COLOR=0 TURBO_UI=false
STATUS=0
run_check() {
  if [ -z "${CODEX_GATE_DIR:-}" ]; then
    pnpm "$@" >>"$LOG" 2>&1 || STATUS=1
    return
  fi
  if ! OUTPUT=$(pnpm "$@" 2>&1); then
    STATUS=1
    printf 'Failed: pnpm %s\n' "$*"
    # Forward locations and diagnostic IDs only. Messages can include source or secrets.
    printf '%s\n' "$OUTPUT" | grep -Eo '[a-zA-Z0-9_./-]+\.(m?tsx?|m?js|json|css|yml|md)(:[0-9]+:[0-9]+|\([0-9]+,[0-9]+\))?|TS[0-9]{4,5}' | head -40
  fi
}
[ -n "${CODEX_GATE_DIR:-}" ] || : >"$LOG"
run_check run types
# //#hooks:test stays out: its suite runs this script, so including it would let
# a broken test fixture recurse into the real checkout.
run_check turbo run //#lint:agent //#format:check //#deps:check //#deps:format:check \
  --output-logs=errors-only --continue=dependencies-successful
# Root tasks drop out of --affected when only workspace files changed, so the
# type check runs as its own affected-scoped pass.
run_check turbo run check-types --affected \
  --output-logs=errors-only --continue=dependencies-successful
printf '%s\n' "$FINGERPRINT" >"$STATE" 2>/dev/null || true
[ "$STATUS" -eq 0 ] && exit 0

[ -z "${CODEX_GATE_DIR:-}" ] || exit 2

ESC=$(printf '\033')
MSG="Stop gate: the fast checks fail on the current working tree (lint, format, syncpack, check-types --affected). Fix the diagnostics below, or tell the user why they are out of scope for this task.

$(sed "s/${ESC}\[[0-9;]*m//g" "$LOG" |
  grep -vE '^[[:space:]]*$|^[[:space:]]*•|cache (hit|miss|bypass)|WARNING|^[[:space:]]*(Tasks|Cached|Time):|: \$ ' |
  tail -n 60)"

if [ -n "${CURSOR_PROJECT_DIR:-}" ]; then
  jq -nc --arg m "$MSG" '{followup_message: $m}'
  exit 0
fi
printf '%s\n' "$MSG" >&2
exit 2
