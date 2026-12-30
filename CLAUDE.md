# claudio-skills repo (the claudio marketplace)

This repo is a Claude Code **plugin marketplace**. It is mostly not application code: JSON manifests + markdown skill definitions consumed by the Claude Code harness, plus the mods' hooks modules. The one exception is `plugins/slack-drafts-mobile/app/`, a small Vercel app with its own `package.json` and `node --test` tests (`artifact/` beside it holds the Artifact version of the page).

## Repo layout

```
claudio-skills/                       # repo folder; the plugin inside is named claudio
├── .claude-plugin/
│   └── marketplace.json              # marketplace manifest — lists every plugin
├── plugins/
│   ├── slack-drafts-mobile/           # optional plugin: a mod, its setup skill and a Vercel app (app/)
│   └── claudio/                       # the main plugin (see below)
│       ├── .claude-plugin/
│       │   └── plugin.json           # plugin manifest
│       ├── skills/                   # skill folders, each with SKILL.md
│       ├── agents/                   # subagents as .md files (optional)
│       ├── hooks/                    # function-hooks mods: usage band (+ pet), /slack-drafts and /work-status panes (register.tsx)
│       ├── types/                    # the mods' $.state contract
│       ├── README.md                 # user-facing plugin docs
│       └── comparison.png            # asset referenced by README
└── README.md                         # marketplace overview, install instructions
```

## How everything wires together

- **Marketplace name**: `claudio` (set in `.claude-plugin/marketplace.json`)
- **GitHub identifier**: `bernardorubin/claudio-skills` (used in `/plugin marketplace add`)
- **Plugins**: `claudio` — bundles 38 skills (no commands) and one hooks module carrying three mods (the usage band with its Pet, `/slack-drafts`, `/work-status`). The `pr-review` skill itself supports three modes: PR review, local diff review, and full-repo audit. Also `slack-drafts-mobile` (`plugins/slack-drafts-mobile/`): an optional mod plus a setup skill and a phone page, a small Vercel app (`app/`) on the user's own Vercel account (the Artifact page was removed in 0.5); it shares only the drafts folder with claudio. Keep each plugin's `version` in sync with its marketplace entry.
- **Install path** (after `/plugin install`): `~/.claude/plugins/cache/claudio/claudio/<version>/`

When users update the marketplace and reinstall, the harness pulls from `main` of this repo via the `git-subdir` source defined in `marketplace.json`.

## Mods (function hooks)

`hooks/register.tsx` holds every hook for all three mods because the engine loads one hooks module per plugin, allows one unmatched `session.start` hook, and never follows `$` across an import. Pure helpers (`slack-html.ts`, `usage-bars.ts`, `pet.ts`, `update-check.ts`, `board.ts`, `slack-send.ts`) can live in their own files. The `slack-drafts-mobile` page's `slack-html.js` is built from `hooks/slack-html.ts` (command in the claudio README's Developing the mods). Check changes with `claude plugin validate` and `claude plugin test` from `plugins/claudio`. In the desktop app a click on an unfocused pane only focuses it, so pane Buttons need two clicks ([anthropics/claude-code#99395](https://github.com/anthropics/claude-code/issues/99395)); a `ui.focus` workaround was tried in 4.0.1 and cannot work, because the pane already reports itself focused when the hook runs.

**No spillover between projects** (`/work-status`): data the pane keeps across sessions is stored per project or per Slack workspace (`~/.config/claudio/work-status/slack/<workspace>.json`), never in one shared file a reader has to filter. Something whose project can't be told is shown nowhere rather than everywhere (`unsorted.json`, an unset folder with no remotes shows no PRs). Any new data source adds a case to the "no spillover" test in `hooks/board.test.tsx` before it ships.

Mod UI gotchas (each cost a round trip in the desktop app):
- `Text` colors must be the theme's keys (`error`, `warning`, `success`, `merged`, `suggestion`, `inactive`); token names like `text-danger` or `text-accent` draw white there.
- A `Button` holds only strings and `Text`; a `Box` inside one makes the engine refuse the whole render, and the test kit doesn't catch it.
- A `Select`'s `label` always draws muted, and a pick stays shown until a redraw: put the action's name in the unpicked option and bump an atom on pick.
- To run a slash command from a mod (a button), use `$.command.run({ command, args })`: `$.prompt.submit` refuses text starting with `/`. A `command.run` hook can't run another command itself (it would wait on its own turn); schedule it with `$.clock.after`, and test it with `mock.clock(...).advance`.
- `$.mcp.call` reaches only servers `/mcp` lists (plugin servers like `plugin:atlassian:atlassian`), not the desktop app's own claude.ai connectors; resolve the name with `$.mcp.connect` first.
- `$.tool.call` from a mod skips the permission prompt and the user's deny rules (those bind the model); only hooks can refuse it. So a mod calls a tool that acts outside the machine only from a person's press, never from an event: the drafts pane's Send is the one case.
- In tests, a missing file is `on('fs.read', () => ({ deny: 'ENOENT' }))`, not an empty value. A dev copy picks up code only after `/reload-plugins`; for a live check, ask the user to press the pane's Refresh rather than wait on a timer.

## Skills only — no commands

This plugin uses **skills exclusively** (no commands). Skills appear in the slash palette as `/<name>` with no `claudio:` prefix, and **auto-trigger** when Claude matches the user's natural language against the skill's `description`.

The historic command/skill split was dropped because the prefix made commands painful to type. Skills cover both use cases:

- For **safety-critical actions** (destructive, wide blast radius), make the skill's `description` narrow and require an explicit user verb (e.g., "Use when the user explicitly asks to..."). This prevents over-triggering.
- For **conversational actions** (PR descriptions, slack messages), make the `description` broad with many trigger phrases.

**The `description` field is load-bearing** — it's what Claude matches against the user's natural language. Include explicit trigger phrases ("Triggers on phrases like ...") for skills you want to be eager. Narrow the description if a skill misfires.

## Adding a new skill

1. Create `plugins/claudio/skills/<name>/SKILL.md` with frontmatter:
   ```
   ---
   name: <name>
   description: <description that drives auto-trigger — include explicit trigger phrases>
   ---
   ```
2. Optionally add `evals/`, `references/`, `scripts/`, etc. as siblings of `SKILL.md`.
   Scripts ship with the plugin and are installed into the plugin cache, so keep them
   dependency-free (stdlib / system tools) and commit them executable — `write-slack-message`
   is the working example. Reference them from `SKILL.md` relative to the skill directory,
   never by an absolute path, since the cache path carries the version number.
3. Document in `plugins/claudio/README.md` and the root `README.md`, and bump the skill count in the plugin README's headline (the manifests deliberately carry no count).

The skill becomes invocable as `/<name>` (no prefix) and via the Skill tool as `claudio:<name>`.

## Adding a new subagent

1. Create `plugins/claudio/agents/<name>.md` with frontmatter:
   ```
   ---
   name: <name>
   description: <when this agent should run; can include "Should automatically run after..." for auto-dispatch>
   # Optional: model: sonnet | opus | haiku — only set if the agent specifically benefits from a fixed model. Default is to inherit the user's active model.
   ---
   ```
2. Body is the agent's system prompt — what it specializes in, how it should behave.
3. Document in the Subagents section of both READMEs.

The agent becomes invocable via the Task tool as `subagent_type: claudio:<name>`.

## Conventions

- **Naming**: keep skill names short and descriptive. They're invoked as `/<name>` with no prefix.
- **No AI co-author lines** in commit messages, PR titles/bodies, or any other artifact. Normal commit-and-push defaults apply here; pushing to `main` is what publishes (see Publishing flow), so that push is the step worth being deliberate about, not the commit.
- **README is the source of truth** for what each skill does — keep it in sync when behavior changes.
- **Single source of truth**: skill files live ONLY here. The user's `~/.claude/commands/` and `~/.claude/skills/` should not contain copies of anything bundled in `claudio` (avoids drift).
- **Config paths**: shared config lives under `~/.config/claudio/` (e.g., `vaults.json` for the vault registry). Env-var overrides are prefixed `CLAUDIO_*` (e.g., `$CLAUDIO_VAULT_USER`).
- **The Desktop-folder rule is duplicated the same way.** Canonical: `work-status-setup` Step 6 (`desktopFolder` in the project's `work-status.json` entry, else `~/Desktop`). Marked copies in every skill that saves to the Desktop: figma-flow-map, figma-triage, handoff, investigate, plate, pr-description, pr-review, promote-to-prod, qa, qa-video, session-status, shipit, standup; wrap-session's cleanup sweeps that whole folder. A new skill that saves to the Desktop carries a copy. Slack drafts and worklogs keep their own locations.
- **Shared vault plumbing is intentionally duplicated** so each skill stays self-contained. Two blocks: the vault-registry resolver (canonical: `vault-keeper` Step 1; copies in save-to-vault, vault-resolve-conflicts, save-session-to-worklog, vault-cleanup) and the git-sync/union-merge block (canonical: `vault-keeper` hard rule 6; copies in save-to-vault Step 6, save-session-to-worklog Step 5.7, vault-cleanup Step 7). Every copy carries an HTML-comment marker. When editing either block, edit the canonical first and propagate to every marked satellite in the same change.

## Versioning

`plugin.json` and `marketplace.json` both have a `version` field — keep them in sync. Bump on meaningful changes (new skill, behavior change). Patch bumps for typo/doc-only changes are optional.

## Publishing flow

1. Make changes, validate JSON files parse:
   ```bash
   python3 -c "import json; json.load(open('.claude-plugin/marketplace.json'))"
   python3 -c "import json; json.load(open('plugins/claudio/.claude-plugin/plugin.json'))"
   python3 -c "import json; json.load(open('plugins/slack-drafts-mobile/.claude-plugin/plugin.json'))"
   ```
2. Commit + push to `main`.
3. On any machine that already has the marketplace: `/plugin marketplace update claudio` → `/plugin install claudio@claudio` to pull updates.

There is no app store, approval process, or release pipeline — pushing to `main` is publishing.
