---
name: save-session-to-worklog
description: Use when the user wants to log today's session work into a monthly worklog file (for standups and invoicing, not git history). Auto-detects project from cwd, vault-aware (routes into the registered vault's raw/work-logs/<user-slug>/ folder when applicable). Triggers on phrases like "save session", "save this session to worklog", "log to worklog", "update my worklog", "add to standup notes", "save-session-to-worklog".
allowed-tools: Read, Write, Edit, Bash(jq:*), Bash(cat:*), Bash(test:*), Bash(ls:*), Bash(date:*), Bash(grep:*), Bash(find:*), Bash(git:*), Bash(gh:*), Bash(mkdir:*)
---

# Save Session to Worklog

Log today's work into a monthly worklog. For standups and invoicing — not git history. Auto-detects project, newest entries at the top.

Each project gets its own file. Multiple repos that belong to the same project (e.g., `acme-web`, `acme-api`, `acme-admin` all belong to "acme") feed into a single log.

**Vault-aware**: if the detected project is registered in `~/.config/claudio/vaults.json`, the worklog is written into the vault's `raw/work-logs/<user-slug>/` folder instead of `~/Desktop/`. The per-user subfolder lets multiple teammates share the same vault (e.g. via a shared git remote) without overwriting each other's worklogs. Projects without a vault keep writing to the Desktop.

## Arguments

`$ARGUMENTS` — Optional. Accepts a project name, extra notes, or flags.

**Examples:**

```
/save-session                                    → auto-detect project, log session work
/save-session --project acme                     → explicitly target the "acme" file
/save-session also helped onboard new dev today  → log session work + manual note
/save-session --dry                              → preview what would be logged without writing
```

## Instructions

### Step 1: Determine the Project

The project name decides which file gets updated. Resolve it in this order:

1. **Explicit flag**: If `$ARGUMENTS` contains `--project <name>`, use that name (lowercased).
2. **Auto-detect from the repo**: Check the current working directory and repo name, then match against the project map below.
3. **Fallback**: Use the repo directory name as the project name.

#### Project Map

> **Customize this for your projects.** The map below is the plugin author's example — replace it with your own directory→project-name mappings. Multiple repos that belong to the same project (e.g. a frontend + backend pair, or a monorepo + sibling repos) should share one project name so they feed into the same worklog file.

| Directory pattern | Project name |
|---|---|
| `beacon-web`, `beacon` | `beacon` |
| `acme`, `acme-web`, `acme-api`, `acme-admin` | `acme` |

If no entry matches, the command falls back to the cwd's directory name as the project — so the map is purely for canonicalizing aliases (e.g., several repos that should share one worklog).

#### Vault routing (via shared registry)

If the current working directory falls under a project that's registered in `~/.config/claudio/vaults.json`, route the worklog into that vault's `raw/work-logs/<user-slug>/` folder. Otherwise, fall back to `~/Desktop/`.

The registry is shared with the `vault-keeper` skill and `/vault-init` skill — single source of truth.

<!-- Copy of the vault-registry resolver — canonical lives in vault-keeper Step 1. Keep in sync (see repo CLAUDE.md "Shared vault plumbing"). -->
```bash
# Resolve cwd → vault path. Walk up the directory tree looking for a registered project.
DIR="$(pwd)"
VAULT=""
if [ -f ~/.config/claudio/vaults.json ]; then
  while [ "$DIR" != "/" ] && [ -z "$VAULT" ]; do
    VAULT=$(jq -r --arg d "$DIR" '.vaults[$d] // empty' ~/.config/claudio/vaults.json 2>/dev/null)
    DIR="$(dirname "$DIR")"
  done
fi
# If $VAULT is empty after this, fall back to ~/Desktop/. Otherwise use $VAULT/raw/work-logs/<user-slug>/.
```

To register a vault for a new project, run `/vault-init` (or edit `~/.config/claudio/vaults.json` directly).

#### User-slug resolution (vault projects only)

Each teammate sharing a vault writes into their own subfolder so worklogs don't collide. Resolve the slug from the first non-empty source in this cascade:

1. `$CLAUDIO_VAULT_USER` (explicit override — escape hatch)
2. `git config user.email`, take the local-part (before `@`), lowercase, replace anything outside `[a-z0-9-]` with `-`, collapse runs of `-`, trim leading/trailing `-`
3. `git config user.name`, same slugify
4. `whoami`
5. If all are empty, error out — don't silently write under a guessed slug

```bash
slugify() {
  echo "$1" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9-' '-' | sed 's/--*/-/g' | sed 's/^-//;s/-$//'
}

USER_SLUG="${CLAUDIO_VAULT_USER:-}"
if [ -z "$USER_SLUG" ]; then
  EMAIL=$(git config user.email 2>/dev/null)
  [ -n "$EMAIL" ] && USER_SLUG=$(slugify "${EMAIL%@*}")
fi
if [ -z "$USER_SLUG" ]; then
  NAME=$(git config user.name 2>/dev/null)
  [ -n "$NAME" ] && USER_SLUG=$(slugify "$NAME")
fi
[ -z "$USER_SLUG" ] && USER_SLUG=$(whoami)
[ -z "$USER_SLUG" ] && { echo "ERROR: could not derive a user slug for the worklog (set CLAUDIO_VAULT_USER to override)" >&2; exit 1; }
```

Skip slug resolution entirely when `$VAULT` is empty (Desktop fallback uses one file per project, no per-user split).

### Step 2: Gather Context

Run these in parallel:

1. **Scan the conversation** — Extract: features built, bugs fixed, PRs created/reviewed, tickets worked on, collaboration, blockers.

2. **Check git log** for today's commits:
   ```bash
   git log --author="$(git config user.name)" --since="midnight" --oneline --no-merges
   ```

3. **Check for PRs** created or updated today:
   ```bash
   gh pr list --author="@me" --state all --json number,title,url,createdAt,state --limit 10
   ```

4. **CRITICAL — Get today's date and day of week from the system** (never guess):
   ```bash
   date "+%A, %B %-d"
   ```
   Use this output verbatim for the day heading. Do NOT calculate the day of week yourself.

5. **Read the newest earlier `Open:` block** for this project: the most recent day before today that has one, in this month's file or, on the first days of a month, the newest file in `archive/`. Check each of its threads against the tracker, GitHub or the live system, not against the conversation. Step 4 carries forward what is still open.

6. **If `$ARGUMENTS` contains extra context** (anything that isn't a flag), note it for inclusion.

### Step 3: Determine the File

Resolve the vault path via the registry lookup above. If a vault is registered:

```
{vault-path}/raw/work-logs/{user-slug}/{month}-{year}-{project}-worklog.md
```

Otherwise:

```
~/Desktop/{month}-{year}-{project}-worklog.md
```

Use lowercase month and project. Get the month/year from `date`. Create `{vault-path}/raw/work-logs/{user-slug}/` if it doesn't exist (`mkdir -p`).

### Step 3.5: Auto-archive past-month worklogs (vault projects only)

Before writing this session's bullets, check if any worklog files in **the current user's folder** (`{vault-path}/raw/work-logs/{user-slug}/`) belong to a past month. If so, move them to `{vault-path}/raw/work-logs/{user-slug}/archive/`. Don't touch other users' folders — each teammate auto-archives their own files when they next run `/save-session`.

```bash
CURRENT_PREFIX="$(date '+%B' | tr '[:upper:]' '[:lower:]')-$(date '+%Y')-"
# e.g., "may-2026-"

USER_DIR="$VAULT/raw/work-logs/$USER_SLUG"
mkdir -p "$USER_DIR/archive"

shopt -s nullglob
for f in "$USER_DIR"/*-worklog.md; do
  base="$(basename "$f")"
  if [[ "$base" != "$CURRENT_PREFIX"* ]]; then
    if git -C "$VAULT" rev-parse --git-dir >/dev/null 2>&1; then
      git -C "$VAULT" mv "raw/work-logs/$USER_SLUG/$base" "raw/work-logs/$USER_SLUG/archive/$base"
    else
      mv "$f" "$USER_DIR/archive/$base"
    fi
  fi
done
```

**Why**: keeps each user's active folder to a single month, makes the current worklog easy to find, and avoids cross-user write conflicts when the vault is shared via a git remote. Wiki citations are path-transparent (filename-only), so the move doesn't break anything.

**Skip silently** if `$USER_DIR` doesn't exist yet (first run for this user) or if no past-month files are present.

### Step 4: Write the Entries

Each entry should be:
- **Concise, action-oriented** (start with a verb)
- **Include ticket IDs** when available (e.g., "ACME-5633: Built smart product lookup")
- **Include PR references** when relevant
- **Mention people** when collaboration happened
- **Note blockers**
- **End the day with an `Open:` block** when work is still open at session end: at most five sub-bullets, each naming the thread, who or what it's blocked on, and the next action (e.g. `- ACME-1234: waiting on Priya to apply the migration; then verify on staging`). It is that day's snapshot for the next session to pick up; live status stays in the tracker, and earlier days' `Open:` blocks are never edited. Omit it when nothing is open.
- **Carry open threads forward, so none is dropped by forgetting.** Every thread in the newest earlier `Open:` block (Step 2) ends up in exactly one place today: a normal bullet saying it closed, when you verified it is done, or a line in today's `Open:` block ending `(open since <Month D>)`, keeping the first date it was opened. A thread you couldn't check is carried, not dropped. Carried threads come first and count toward the five; if there are more than five, say so in the confirmation instead of cutting one silently. A thread nobody will act on leaves only when the user says to drop it.

#### Grouping Related Work

Group 2+ related bullets under a parent with indented sub-bullets:

```markdown
- ACME-5649: Investigated cart payment-after-timeout bug
  - Root cause: timer uses setInterval which browsers throttle when backgrounded
  - Fix: wall-clock time with visibilitychange listener
  - Created Jira ticket and assigned to self
```

Standalone items stay flat. Aim for 3-6 top-level entries per day.

**If `--dry` flag is present**: Show what would be written without modifying the file. Then stop.

### Step 5: Update the File

**Structure is simple: header + flat list of days, newest first. No week groupings.**

**If the file doesn't exist** — create it:

```markdown
# {Month} {Year} — {Project} Work Summary

**{DayOfWeek}, {Month} {date}**
- {bullet 1}
- {bullet 2}
```

**If the file exists** — read it and:

1. **If today's date heading already exists**: Append new bullets under it, above that day's `Open:` block (skip duplicates by checking ticket IDs and PR numbers). Then replace the block with the current snapshot: drop threads that are now done, add new ones. Each day keeps at most one `Open:` block, always last.

2. **If today's date heading doesn't exist**: Insert a new day heading + bullets **immediately after the `# Title` line** (before all other day entries). This keeps newest entries at the top.

**Never modify or rewrite previous days' entries.**

### Step 5.7: Sync the vault to its remote (git-backed vaults only)

If the worklog went into a vault (`$VAULT` is set) and that vault is a git repo with an `origin` remote, commit and push what you just wrote (the worklog file and any archived files from Step 3.5), auto-resolving conflicts by **union-merge**. This keeps a shared vault in sync across machines/teammates with no manual git step. The vault is its own repo, separate from any code repo, and is meant to be synced continuously, so **push it without asking** (this does not affect code-repo push approvals). Skip silently for the Desktop fallback (`$VAULT` empty) or a vault with no remote.

<!-- Copy of the vault git-sync block — canonical lives in vault-keeper hard rule 6. Keep in sync (see repo CLAUDE.md "Shared vault plumbing"). -->
```bash
if [ -n "$VAULT" ] && git -C "$VAULT" rev-parse --git-dir >/dev/null 2>&1 \
   && git -C "$VAULT" remote get-url origin >/dev/null 2>&1; then
  if [ -n "$(git -C "$VAULT" status --porcelain)" ]; then
    git -C "$VAULT" add -A
    git -C "$VAULT" commit -q -m "worklog: $PROJECT $USER_SLUG $(date +%Y-%m-%d)"
  fi
  BRANCH="$(git -C "$VAULT" rev-parse --abbrev-ref HEAD)"
  git -C "$VAULT" pull --rebase origin "$BRANCH"   # sync teammates first
  git -C "$VAULT" push origin "$BRANCH"
fi
```

**Auto-resolve conflicts by union-merge.** If the `pull --rebase` conflicts (a teammate wrote to `wiki/log.md` or their own worklog), keep **BOTH** sides — never discard either. `wiki/log.md` and the per-user worklogs are append-only and union cleanly (interleave the entries). This is the [[vault-resolve-conflicts]] behavior — invoke that skill, or apply it inline: replace each `<<<<<<< / ======= / >>>>>>>` block with both sides concatenated, then `git -C "$VAULT" add -A && git -C "$VAULT" rebase --continue`, then push. Only stop and surface if a conflict genuinely can't be union-merged. Use `git -C "$VAULT"` (never `cd`) so the ops stay scoped to the vault.

### Step 6: Confirm

Tell the user:
- The file path
- How many items were logged
- A quick preview of the bullets added
- Whether the vault was committed + pushed (from Step 5.7)
- Which earlier `Open:` threads closed and which were carried forward (and since when)

Keep it brief.

## Format Reference

```markdown
# April 2026 — Acme Work Summary

**Wednesday, April 8**
- ACME-5678: Implemented analytics events for smart product discovery, created PR #557
- ACME-5679: Coordinated Mixpanel event approach with Priya
  - Initially built direct mixpanel_track() calls, Priya clarified SNS → event router pattern
  - Closed backend PR, kept frontend skip proxy PR open

**Tuesday, April 7**
- ACME-5668: Fixed Stripe payment errors not surfaced to UI
  - Root cause: Stripe error objects aren't Error instances, instanceof check failed
  - Fix: extract result.error.message directly, display inline for retry

**Monday, April 6**
- ACME-5633: Built smart product lookup feature
  - 10 new files, 6 modified, PR #551 targeting staging
```

## Edge Cases

- **Multiple sessions in one day**: Append new bullets under the existing day heading. Check for duplicates.
- **Session with no real work**: Don't force entries. Tell the user nothing to log.
- **Work spanning midnight**: Use the date when the session started.
- **First day of a new month**: Create a fresh file. Its `Open:` block still carries last month's open threads (read them from the newest file in `archive/`).
- **Nothing to log, but threads are open**: still write today's heading with just the carried `Open:` block, so the newest day is always the current list.
- **Cross-project work**: Only log work for the detected project. Mention the user may want to run `/save-session --project <other>` separately.
