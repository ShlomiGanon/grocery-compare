# Agent setup on a new machine

One-time setup of the coding agent (Claude Code) on a machine that already has a working clone ([SETUP.md](SETUP.md)). The
agent's instructions live in the tracked [AGENTS.md](../AGENTS.md); the local `.claude/` folder only holds this machine's settings
and session data.

> **`.claude/` is git-ignored and must stay so** (at any depth, together with `CLAUDE.md`, `CLAUDE.local.md` and `.mcp.json`).
> `.gitignore`, the pre-commit hook and `scripts/hygiene.sh` all refuse it. Never move instructions into it: put them in
> `AGENTS.md` or `docs/STATUS.md`, where every machine sees them.

## 1. Install the Claude Code CLI

Windows (PowerShell), the native installer:

```powershell
irm https://claude.ai/install.ps1 | iex
```

or, with Node.js already installed: `npm install -g @anthropic-ai/claude-code` (a global tool install; the repository itself
uses pnpm only). Check with `claude --version`, then run `claude` once and sign in.

## 2. Local settings: no co-author trailer

Create `.claude/settings.json` in the repository folder (it is git-ignored) with exactly:

```json
{
  "includeCoAuthoredBy": false
}
```

Commits are authored by the owner alone; the tracked `commit-msg` hook rejects a `Co-Authored-By` or "Generated with" line in any
case.

## 3. The Apple design skill

The UI follows Apple's Human Interface Guidelines through the `apple-design` plugin (marketplace `tzzs/apple-design-skill`).
Install it at **user** scope from inside a `claude` session:

```text
/plugin marketplace add tzzs/apple-design-skill
/plugin install apple-design@tzzs
```

Choose "user" scope when asked (so it is not written into the project). Verify with `/apple-design` (listed as
`apple-design:apple-design`); it should load the HIG reference skill. Restart the session if it does not appear.

**In the Claude desktop app** (Code tab) the `/plugin` dialog is not available. Install from a PowerShell terminal with the
`claude` command instead (how machine B got it, 2026-12-07); a running session may pick it up, otherwise start a new one:

```text
claude plugin marketplace add tzzs/apple-design-skill
claude plugin install apple-design@tzzs --scope user
claude plugin list        # must show apple-design
```

Fallback, only if that install is not possible: the directory plugin **"Mobile App Design (iOS)"** (UXKIN); its skills
`ios-screens`, `ios-flows` and `ios-review` also count as the Apple design skill for AGENTS.md (D-35). Its UXKIN MCP server is
optional and not used: the agent sends no project data to it.

## 4. Local CLAUDE.md that points to AGENTS.md

Create `.claude/CLAUDE.md` with this single line, so the tracked `AGENTS.md` stays the only source of instructions:

```text
Read AGENTS.md first.
```

## 5. Start a session

```bat
cd grocery-compare
git pull
claude
```

## 6. The first message

```text
Read AGENTS.md and docs/STATUS.md. Verify the setup: git identity, core.hooksPath = scripts/git-hooks, gitleaks on PATH,
an Apple design skill loads (apple-design or Mobile App Design (iOS)), dependencies installed, and bash scripts/ci-local.sh lint typecheck test passes if memory allows.
Report what you found, then continue the queue in docs/STATUS.md under the autonomy mode.
```

## Checklist

- [ ] `claude --version` works and you are signed in
- [ ] `.claude/settings.json` has `"includeCoAuthoredBy": false`
- [ ] `/apple-design` loads (desktop app: the "Mobile App Design (iOS)" skills load)
- [ ] `.claude/CLAUDE.md` holds only `Read AGENTS.md first.`
- [ ] `git status` shows nothing from `.claude/` (it is ignored)
- [ ] `git config core.hooksPath` prints `scripts/git-hooks`; `gitleaks version` works
