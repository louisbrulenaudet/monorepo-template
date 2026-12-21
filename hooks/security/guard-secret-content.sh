#!/usr/bin/env sh
#
# Claude Code and Codex (Cursor has no before-file-edit event); stdout stays silent.
# Scope and rationale: hooks/AGENTS.md, "Content guard".

HOOK_LIB="${0%/*}/../lib"
[ -r "$HOOK_LIB/guard.sh" ] || {
  printf 'guard fault in %s: cannot read %s/guard.sh\n' "${0##*/}" "$HOOK_LIB" >&2
  exit 2
}
. "$HOOK_LIB/guard.sh"

# Write -> .content; Edit -> .new_string. Both are scanned the same way.
CONTENT=$(field '.tool_input.content // .tool_input.new_string')
[ -n "$CONTENT" ] || emit_allow

FILE=$(field '.tool_input.file_path')
[ -n "$FILE" ] || FILE='(unknown file)'

# Each entry: <label>|<extended regex>. Lengths are chosen so that obvious
# placeholders (AKIA..., sk-ant-xxx) do not match.
scan() {
  # grep returns 1 for a clean scan. Other failures must deny the write.
  if sc_matches=$(printf '%s\n' "$CONTENT" | grep -nE -e "$2" 2>/dev/null); then
    sc_lines=$(printf '%s\n' "$sc_matches" | cut -d: -f1 | tr '\n' ' ')
    emit_deny "Blocked: this write appears to contain a live credential ($1) at line(s): ${sc_lines% }. File: $FILE. Never commit secrets - see .claude/rules/core/guardrails.md. Put the real value outside the repo - a Worker secret (bindings.secret() in cloudflare.config.ts, set with --secrets-file or cf workers secrets update) or the shell environment for local runs (a gitignored Worker .env; never .dev.vars) - and reference it through the environment; keep only a placeholder in tracked source."
  elif [ "$?" -ne 1 ]; then
    emit_fault "credential scan failed"
  fi
}

scan 'AWS access key id' 'AKIA[0-9A-Z]{16}'
scan 'private key block' '-----BEGIN[A-Z ]*PRIVATE KEY-----'
scan 'GitHub token' 'gh[pousr]_[A-Za-z0-9]{36,}'
scan 'GitHub fine-grained token' 'github_pat_[A-Za-z0-9_]{36,}'
scan 'Cloudflare API credential' 'cf(k|ut|at|ast)_[A-Za-z0-9_-]{40,}'
scan 'Sentry org auth token' 'sntrys_[A-Za-z0-9+/=]+_[A-Za-z0-9+/]{43}'
scan 'Slack token' 'xox[baprs]-[0-9A-Za-z-]{10,}'
scan 'Anthropic API key' 'sk-ant-[A-Za-z0-9_-]{24,}'
scan 'OpenAI API key' 'sk-(proj-)?[A-Za-z0-9]{32,}'
scan 'Google API key' 'AIza[0-9A-Za-z_-]{35}'
scan 'Stripe secret key' 'sk_live_[0-9A-Za-z]{20,}'
scan 'JSON web token' 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'

# Unprefixed pre-2026 Cloudflare tokens stay unscanned: that bare shape matches minified JS and hashes.

emit_allow
