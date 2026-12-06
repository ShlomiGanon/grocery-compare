# Contributing

How work is done in this repository. The rules come from the plan's working rules ([WORK_PLAN.md](WORK_PLAN.md#working-rules-apply-to-every-phase),
Revision 5) and the decisions in [DECISIONS.md](DECISIONS.md); this file is the practical summary.

## Branches

- `main` is always runnable. Nothing is committed directly on `main`.
- One branch per unit of work, from the latest `main`:
  - `feature/<phase>-<slug>` for a phase (`feature/12-mobile-expo`);
  - `fix/<slug>` for a fix found after a merge;
  - `design/<phase>-<slug>` for a design note that is reviewed before code;
  - `docs/<slug>` for documentation only;
  - `spike/<phase>-<slug>` for an evaluation with no production code.
- A branch that waited while `main` moved is rebased onto `main` before it is checked and merged.

## Commits

- Conventional Commits in English: `feat(api): …`, `fix(web): …`, `docs: …`, `test(api): …`, `perf(…)`, `refactor(…)`, `chore: …`. One
  logical change per commit.
- Authored by the owner's configured git identity (`git config user.name` / `user.email`); never `--author`.
- No `Co-Authored-By:` and no "Generated with" lines. Mentioning the tools used is fine. The `commit-msg` hook rejects the trailers.
- Files are added **by name** (`git add path/to/file`). Never `git add .` or `git add -A`: they pick up files that must stay local.
- Line endings are LF everywhere (`.gitattributes`); only `.bat` / `.cmd` files are CRLF on disk.
- pnpm only (`pnpm test`, `pnpm -r build`); never npm scripts.

## Merging

1. Rebase onto `main` if it moved.
2. Update `README.md` (it describes `main` as it is) and [STATUS.md](STATUS.md) ("Last updated", the branch table, the queue).
3. Check, with enough free memory ([STATUS.md](STATUS.md#memory-ram-needs)): `bash scripts/ci-local.sh` (all jobs) for code;
   `bash scripts/ci-local.sh lint typecheck test` is enough for documentation-only branches.
4. `bash scripts/hygiene.sh <branch>`: must print no FAIL.
5. `git checkout main && git merge --no-ff <branch>`, delete the branch, push `main` (and the tag, if the plan assigns one).
6. Tags only where the plan assigns them: `git tag -a vX.Y.Z -m "Phase N: summary"` on `main`.

Hosted CI (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request: secrets, lint, typecheck, test, e2e,
build, docker.

## Files that are never tracked

`.gitignore` keeps these out, the pre-commit hook blocks them, and `scripts/hygiene.sh` fails if any is tracked:

- `.env` and every copy of it (`.env.local`, `.env.bak`, …); only `.env.example` is tracked, with placeholder values;
- databases and their side files (`*.db`, `*.sqlite*`, `-journal`, `-wal`, `-shm`) and `backups/` folders;
- logs (`logs/`, `*.log`);
- keys and certificates (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`), `.npmrc`;
- the agent configuration: `.claude/` at any depth, `CLAUDE.md`, `CLAUDE.local.md`, `.mcp.json`. They hold one machine's local
  settings and the agent's session data (transcripts, caches, plugin state), which are personal, machine-specific and may contain
  secrets from a session. Agent instructions belong in the tracked [AGENTS.md](../AGENTS.md); setting up the agent on a machine:
  [AGENT_SETUP.md](AGENT_SETUP.md).

## Sensitive data

**The repository is private, and it is treated as if it were public.** Nothing sensitive is ever committed:

- `.env` files and any backup of them;
- API keys and tokens: PriceIL, geocoding (Google), JWT secrets, Redis passwords;
- the real database and its backups (they hold user accounts), logs, session data, any personal data of users;
- portal credentials of the chains beyond the public account a chain itself publishes (Rami Levy's published `RamiLevi` account
  with an empty password is the one allowed case).

Tests use obviously fake values (they contain the word `secret`, or `dev-only-change-me`); `.env.example` holds placeholders only.

**How it is enforced:**

| Where | What runs |
|---|---|
| Every commit | `scripts/git-hooks/pre-commit`: blocks forbidden paths, then `gitleaks git --pre-commit --staged` with `.gitleaks.toml`; without gitleaks a basic pattern scan runs and warns. `scripts/git-hooks/commit-msg`: blocks the trailers. Turn the hooks on once per clone: `bash scripts/install-hooks.sh` (the Windows setup script does it) |
| Every merge and push | `bash scripts/hygiene.sh`: trailers, forbidden tracked paths on every branch, gitleaks over the whole history, LF check |
| Every push to GitHub | the `secrets` job in CI: the same hygiene script over the full history, with a pinned gitleaks |
| Before the first push | a one-time scan of the whole history (done 2026-12-06: no secrets, no forbidden paths; [DECISIONS.md](DECISIONS.md)) |

`.gitleaks.toml` extends gitleaks' built-in rules with the project's own secret settings (`JWT_SECRET`, `PRICEIL_API_KEY`,
`GOOGLE_GEOCODING_*`, `REDIS_PASSWORD` written as `NAME=value`), Redis URLs with a password and literal bearer tokens. Each allowlist
entry says why it is not a secret. Add an allowlist entry only for a value that is provably fake or public, with the reason.

**If a secret is committed:** do not push. Remove it from the commit (`git commit --amend`, or rewrite the unpushed branch), and
rotate the secret anyway. If it was already pushed, tell the owner at once: rotate first, then decide on a history rewrite.

## Data safety

- The real API's database is never touched by tests, scripts or demo runs. Demo runs use `DATABASE_PATH=:memory:` or a separate
  file; demo mode refuses a database that holds real data (`DEMO_ALLOW_REAL_DB=0`).
- Pending migrations are preceded by a backup; daily backups go to `<database folder>/backups` (git-ignored).
- One heavy process at a time on small machines; never disable the memory-pressure guard.
- Data comes only from the official sources: PriceIL's API and the chains' official price-transparency portals (file lists and
  published files only; nothing scraped from the chains' websites).

## What only the owner does

- Accounts, money, legal judgement, store submissions: the GitHub repository and its settings, Apple / Google developer accounts,
  chain logos.
- The agreement check C6 (`pnpm prices:agreement`) and switching any chain to `PRICE_FILES_MODE=on`.
- The manual NVDA pass.
- Decisions the plan reserves for the owner. Everything else is decided with a reasonable, reversible default that is written down
  in [DECISIONS.md](DECISIONS.md).

## Design notes before code

Large changes (each Phase 11 layer, the mobile app) start with a design note in `docs/` on a `design/…` branch: goal, requirements,
data model, failure modes, measurements, open decisions with a proposed default. The note is merged before the code branch starts;
the code follows it, and a deviation is recorded in the note.
