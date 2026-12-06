#!/usr/bin/env bash
# Checks run before every merge and every push (docs/CONTRIBUTING.md). Exits non-zero on any finding.
#
#   bash scripts/hygiene.sh              # every local branch
#   bash scripts/hygiene.sh main feature/x   # the given refs
#   bash scripts/hygiene.sh --ci         # CI: the checked-out history only (needs a full-depth checkout)
#   bash scripts/hygiene.sh --files README.md   # quick mode: forbidden-path and secret scan of the given files only
#                                               # (scripts/setup-windows.bat uses it to prove the scan works)
#
# 1. no co-author / "generated with" trailer in any commit message
# 2. no forbidden path tracked (secrets, databases, backups, logs, keys, agent configuration)
# 3. the secret scan (gitleaks, .gitleaks.toml) over the whole history of the refs
# 4. LF line endings in the working tree's tracked text files (CRLF only where .gitattributes asks for it)
# 5. a warning when the current branch does not update docs/STATUS.md
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
. scripts/lib-sensitive.sh

ci=0
refs=()
files=()
mode=refs
for a in "$@"; do
  if [ "$a" = "--ci" ]; then ci=1
  elif [ "$a" = "--files" ]; then mode=files
  elif [ $mode = files ]; then files+=("$a")
  else refs+=("$a"); fi
done

# quick mode: only the given files, no history
if [ $mode = files ]; then
  [ ${#files[@]} -gt 0 ] || { echo "usage: bash scripts/hygiene.sh --files FILE..."; exit 2; }
  fail=0
  bad=$(printf '%s
' "${files[@]}" | forbidden_paths)
  if [ -z "$bad" ]; then printf '%-28s %s
' "paths" "ok"; else printf '%-28s %s
' "paths" "FAIL:"; echo "$bad" | sed 's/^/    /'; fail=1; fi
  gl=$(find_gitleaks)
  if [ -z "$gl" ]; then printf '%-28s %s
' "secret scan" "FAIL: gitleaks not found; $GITLEAKS_HELP"; exit 1; fi
  for f in "${files[@]}"; do
    if out=$("$gl" dir --redact --no-banner -c .gitleaks.toml "$f" 2>&1); then printf '%-28s %s
' "secret scan ($f)" "ok"
    else printf '%-28s %s
' "secret scan ($f)" "FAIL (values redacted):"; echo "$out" | sed 's/^/    /'; fail=1; fi
  done
  exit $fail
fi
if [ $ci -eq 1 ]; then refs=(HEAD); fi
if [ ${#refs[@]} -eq 0 ]; then mapfile -t refs < <(git for-each-ref --format='%(refname:short)' refs/heads); fi

fail=0
say() { printf '%-28s %s\n' "$1" "$2"; }

# 1. trailers
t=$(git log --format=%B "${refs[@]}" | grep -icE '^co-authored-by:|generated with' || true)
if [ "$t" = "0" ]; then say "trailers" "ok"; else say "trailers" "FAIL: $t line(s)"; fail=1; fi

# 2. forbidden tracked paths, per ref
for r in "${refs[@]}"; do
  bad=$(git ls-tree -r --name-only "$r" | forbidden_paths)
  if [ -z "$bad" ]; then say "tracked paths ($r)" "ok"; else say "tracked paths ($r)" "FAIL:"; echo "$bad" | sed 's/^/    /'; fail=1; fi
done

# 3. secret scan over the history of the refs
gl=$(find_gitleaks)
if [ -z "$gl" ]; then
  say "secret scan" "FAIL: gitleaks not found; $GITLEAKS_HELP"
  fail=1
else
  if [ $ci -eq 1 ]; then opts="HEAD"; else opts="${refs[*]}"; fi
  if out=$("$gl" git --log-opts="$opts" --redact --no-banner -c .gitleaks.toml . 2>&1); then
    say "secret scan" "ok ($(echo "$out" | grep -oE '[0-9]+ commits scanned' | head -1))"
  else
    say "secret scan" "FAIL (values redacted):"; echo "$out" | sed 's/^/    /'; fail=1
  fi
fi

# 4. line endings (working tree of the current checkout)
crlf=$(git ls-files --eol | awk '$2 == "w/crlf" && $0 !~ /eol=crlf/ {print $NF}')
if [ -z "$crlf" ]; then say "line endings" "ok"; else say "line endings" "FAIL: CRLF in"; echo "$crlf" | sed 's/^/    /'; fail=1; fi

# 5. STATUS.md kept current (warning only)
if [ $ci -eq 0 ]; then
  cur=$(git branch --show-current)
  if [ -n "$cur" ] && [ "$cur" != "main" ] && ! git diff --name-only "main...$cur" | grep -qx 'docs/STATUS.md'; then
    say "status" "warning: $cur does not update docs/STATUS.md (update it before merging)"
  fi
fi

exit $fail
