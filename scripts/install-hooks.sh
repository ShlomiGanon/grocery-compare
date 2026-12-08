#!/usr/bin/env bash
# Turns on the repository's git hooks (pre-commit: forbidden paths and secrets; commit-msg: no trailers). Run once per clone.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git config core.hooksPath scripts/git-hooks
echo "git hooks enabled: $(git config core.hooksPath)"
. scripts/lib-sensitive.sh
if [ -z "$(find_gitleaks)" ]; then echo "note: gitleaks not found; the hook falls back to a basic scan. To get the full scan: $GITLEAKS_HELP"; fi
