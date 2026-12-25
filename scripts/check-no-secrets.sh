#!/usr/bin/env bash
# Offline, grep-based secret scan. Exits non-zero (and prints the offending lines) if it finds
#   * files that must never be committed (.env, private keys, token files), or
#   * text that looks like a credential (cloud keys, GitHub/Slack tokens, private-key blocks,
#     hard-coded password/secret/api_key assignments).
# It scans tracked plus not-yet-ignored new files (or all files if this is not a git checkout). No network access.
# It is a safety net, not a guarantee: a real secret scanner (gitleaks, trufflehog) catches more.
set -u
cd "$(dirname "$0")/.."

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  files=$(git ls-files --cached --others --exclude-standard)
else
  files=$(find . -type f -not -path './.git/*' -not -path './venv/*' -not -path './.venv/*' | sed 's|^\./||')
fi

status=0

# 1) File names that should never be in the repository.
bad_names=$(printf '%s\n' "$files" | grep -E '(^|/)\.env($|\.)|\.pem$|\.key$|\.p12$|\.pfx$|(^|/)id_rsa|credentials.*\.json$|\.token$' | grep -vE '(^|/)\.env\.example$')
if [ -n "$bad_names" ]; then
  echo "FAIL: files that must not be committed:"; echo "$bad_names"; status=1
fi

# 2) Content patterns. Binary files and this script itself are skipped.
patterns=(
  'AKIA[0-9A-Z]{16}'                                   # AWS access key id
  'ASIA[0-9A-Z]{16}'
  'gh[pousr]_[A-Za-z0-9]{36,}'                         # GitHub tokens
  'github_pat_[A-Za-z0-9_]{20,}'
  'xox[baprs]-[A-Za-z0-9-]{10,}'                       # Slack tokens
  'sk-[A-Za-z0-9]{32,}'                                # generic "sk-" API keys
  'AIza[0-9A-Za-z_-]{35}'                              # Google API key
  '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----'              # private key blocks
  "(password|passwd|secret|api[_-]?key|auth[_-]?token)[\"']?[[:space:]]*[:=][[:space:]]*[\"'][^\"'\$ {}<>]{8,}[\"']"  # hard-coded assignment
)
for f in $files; do
  [ "$f" = "scripts/check-no-secrets.sh" ] && continue
  [ -f "$f" ] || continue
  grep -Iq . "$f" 2>/dev/null || continue   # skip binary / empty files
  for p in "${patterns[@]}"; do
    hits=$(grep -nEi -- "$p" "$f" 2>/dev/null | grep -viE 'change-me|placeholder|example|your[_-]' | head -3)
    if [ -n "$hits" ]; then
      echo "FAIL: possible secret in $f"; echo "$hits" | sed 's/^/    /'; status=1
    fi
  done
done

if [ $status -eq 0 ]; then
  echo "OK: no secrets found in $(printf '%s\n' "$files" | wc -l | tr -d ' ') files."
fi
exit $status
