# Shared by scripts/hygiene.sh and scripts/git-hooks/pre-commit (sourced, not run).
# The repository is treated as public: these paths never enter git (docs/CONTRIBUTING.md, "Sensitive data").

# Extended regex over repository paths. .env.example files are the only allowed .env* files.
FORBIDDEN_PATHS_RE='(^|/)\.env($|\.)|(^|/)[^/]*\.(db|sqlite|sqlite3)$|-journal$|\.db-(wal|shm)$|(^|/)backups?/|(^|/)logs?/|\.log$|\.(pem|key|p12|pfx)$|(^|/)id_(rsa|ed25519)|(^|/)\.claude(/|$)|(^|/)CLAUDE(\.local)?\.md$|(^|/)\.mcp\.json$|(^|/)\.npmrc$'
ALLOWED_PATHS_RE='(^|/)\.env\.example$'

# prints the forbidden paths among those read from stdin (one per line)
forbidden_paths() {
  grep -E "$FORBIDDEN_PATHS_RE" | grep -Ev "$ALLOWED_PATHS_RE" || true
}

# the gitleaks binary: $GITLEAKS, or gitleaks on PATH; empty when not installed
find_gitleaks() {
  if [ -n "${GITLEAKS:-}" ] && [ -x "$GITLEAKS" ]; then echo "$GITLEAKS"; return; fi
  command -v gitleaks 2>/dev/null || command -v gitleaks.exe 2>/dev/null && return 0
  # where scripts/setup-windows.bat puts it when winget cannot (a new terminal also finds it on the user PATH)
  if [ -n "${LOCALAPPDATA:-}" ] && [ -x "$(cygpath -u "$LOCALAPPDATA" 2>/dev/null)/gitleaks/gitleaks.exe" ]; then echo "$(cygpath -u "$LOCALAPPDATA")/gitleaks/gitleaks.exe"; fi
  true
}

GITLEAKS_HELP='install gitleaks v8.30+ (one binary: https://github.com/gitleaks/gitleaks/releases) and put it on PATH, or set GITLEAKS=/path/to/gitleaks'
