---
name: save-to-vault
description: >-
  Use for a deliberate end-of-session sweep that files everything worth keeping from
  the whole conversation into the project's registered knowledge vault, deduped
  against what's already there. Triggers on "save to vault", "save this session to the
  vault", "dump this session to the wiki", "file everything worth keeping". Single
  facts during work: vault-keeper. Worklog plus vault: wrap-session.
allowed-tools: Read, Write, Edit, Bash(jq:*), Bash(cat:*), Bash(test:*), Bash(ls:*), Bash(date:*), Bash(grep:*), Bash(find:*), Bash(git:*)
---

# Save to Vault

A one-pass, deliberate sweep of the **current conversation** into the project's knowledge vault. Where `vault-keeper` files facts incidentally as they come up during work, this skill is the explicit "we're done, now capture everything worth keeping" command — the session-level analogue of `vault-keeper`'s ingest mode, with the conversation itself as the source.

This skill does NOT reinvent the vault's mechanics. It **defers to `vault-keeper`'s write-mode rules and the vault's own `CLAUDE.md`** for page format, citation style, folder choice, and the index/log update. Its only added value is scope and intent: review the *whole* session, decide what clears the bar, file it all, and report.

---

## Step 1 — Resolve the vault

Same registry lookup as `vault-keeper`. Walk up the cwd directory tree against `~/.config/claudio/vaults.json`:

<!-- Copy of the vault-registry resolver — canonical lives in vault-keeper Step 1. Keep in sync (see repo CLAUDE.md "Shared vault plumbing"). -->
```bash
test -f ~/.config/claudio/vaults.json || { echo "no-registry"; exit 0; }
DIR="$(pwd)"
VAULT=""
while [ "$DIR" != "/" ] && [ -z "$VAULT" ]; do
  VAULT=$(jq -r --arg d "$DIR" '.vaults[$d] // empty' ~/.config/claudio/vaults.json 2>/dev/null)
  DIR="$(dirname "$DIR")"
done
echo "${VAULT:-(no vault for this project)}"
```

**If no vault matches** (or `no-registry`): unlike `vault-keeper` (which self-terminates silently because it auto-fires), this skill was invoked explicitly, so offer to set one up in one line: "No vault is registered for this project, so there's nowhere to file this session. Set one up now with `/vault-init`? (yes / skip)". On yes, run the `vault-init` skill, then re-run the lookup above and continue with the new vault. On skip, stop.

**If a vault matches**: continue.

## Step 2 — Load the vault's schema

Read `{vault}/CLAUDE.md` once. It is the schema authority — page format, citation conventions, folder semantics, auto-update triggers, hard rules. Everything you write must conform to it. If it's missing, the vault is malformed: surface that and suggest `/vault-init`; don't improvise rules.

Also read `{vault}/wiki/index.md` to learn what pages already exist (so you file into the right ones and don't create near-duplicates).

## Step 3 — Sweep the conversation

Scan the entire session and extract every finding that clears the vault's filing threshold (the vault's `CLAUDE.md` defines it; typically: *would knowing this have saved 5+ minutes at session start?*). Pull from these categories:

- **Debugging findings** — root cause + the reusable fix or diagnostic signature → `wiki/playbooks/<topic>.md`
- **Integration details/quirks** — non-obvious behavior of a third-party service or API → `wiki/integrations/<service>.md`
- **Architectural decisions + rationale** → relevant `wiki/projects/*.md` and/or `wiki/concepts/*.md`
- **Team/ownership facts** — who owns what, who to ping, expertise → `wiki/people/<name>.md`
- **Epic context** spanning multiple files/sessions → `wiki/tickets/<ID>.md` (decisions, gotchas, rationale; never status)
- **Decisions the user made** → `wiki/decisions.md` (date, their words verbatim, caveats, scope). Only what they actually decided; a letter answer to your own reframing is not a decision to drop a requirement.
- **New terms/concepts** used repeatedly → `wiki/concepts/<term>.md`

**Skip**: status of any kind (ticket or PR state, what's in progress or blocked, next steps, QA results, ship dates: the tracker owns it), anything the source code already documents clearly, and one-off trivia. Open threads belong in the worklog's `Open:` block, not the wiki.

## Step 4 — Dedupe, then write

For each finding, before writing:

1. **Check whether it's already filed.** `vault-keeper` may have written some of it proactively earlier in the same session (this is common). Read the candidate target page. If the fact is already there and current, skip it. If it's there but now contradicted or outdated, update it — and per the vault's hard rules, mark contradictions explicitly rather than silently overwriting (note both claims, link the newer source).
2. **Write the new/changed facts** into the appropriate page as current truth: replace a superseded line rather than stacking a dated update under it (git keeps the history), following the vault `CLAUDE.md`'s page format and citation rules. Add `[[wiki-links]]` in both directions; if you introduce a link to a page that doesn't exist yet, stub it (summary line + Related pages section — no empty pages).

When uncertain which folder a finding belongs in, ask the user rather than guessing.

## Step 5 — Update the index (required)

After all writes, refresh the affected entries in `{vault}/wiki/index.md` (one short line per page). Don't append to `wiki/log.md`: it holds milestones only (init, ingest, lint, archive), and the Step 6 commit message records what this sweep filed. Follow the vault's `CLAUDE.md` if it says otherwise.

## Step 6 — Sync the vault to its remote (git-backed vaults only)

If the vault is a git repo with a remote, commit and push everything you just wrote, and auto-resolve any conflict by **union-merge**. This keeps a shared vault in sync across machines/teammates with no manual git step. The vault is its own repo, separate from any code repo, and is designed to be synced continuously, so **push it without asking** (this does not affect code-repo push approvals). Skip silently if the vault isn't a git repo or has no `origin` remote (a local-only vault).

<!-- Copy of the vault git-sync block — canonical lives in vault-keeper hard rule 6. Keep in sync (see repo CLAUDE.md "Shared vault plumbing"). -->
```bash
# $VAULT was resolved in Step 1. Always use `git -C "$VAULT"`, never cd.
if git -C "$VAULT" rev-parse --git-dir >/dev/null 2>&1 \
   && git -C "$VAULT" remote get-url origin >/dev/null 2>&1; then
  if [ -n "$(git -C "$VAULT" status --porcelain)" ]; then
    git -C "$VAULT" add -A
    git -C "$VAULT" commit -q -m "vault: <short summary of what this sweep filed>"
  fi
  BRANCH="$(git -C "$VAULT" rev-parse --abbrev-ref HEAD)"
  git -C "$VAULT" pull --rebase origin "$BRANCH"   # sync teammates first
  git -C "$VAULT" push origin "$BRANCH"
fi
```

**Auto-resolve conflicts by union-merge.** If the `pull --rebase` conflicts (a teammate edited the same page/log), keep **BOTH** sides — never discard either. `wiki/log.md` and per-user worklogs are append-only and union cleanly; a wiki page edited on both sides keeps both statements (mark the contradiction per the vault's hard rules). This is exactly the [[vault-resolve-conflicts]] behavior — invoke that skill, or apply it inline: for each conflicted file replace the `<<<<<<< / ======= / >>>>>>>` block with both sides concatenated, then `git -C "$VAULT" add -A && git -C "$VAULT" rebase --continue`, then push. Only stop and surface if a conflict genuinely can't be union-merged.

## Step 7 — Report

Tell the user briefly what was filed — one line per page touched, in the form `Filed [[page-name]] — <hook>`. If nothing cleared the bar (e.g. a short or purely conversational session, or everything was already filed by `vault-keeper`), say so plainly instead of forcing entries. If the vault was synced, note it in one line (e.g. `Committed + pushed to the vault remote.`).

---

## Relationship to other skills

| Skill | When | Scope |
|---|---|---|
| `vault-keeper` | Auto-fires during work; ambient | One or two pages per incidental finding |
| **`save-to-vault`** | Explicit, end-of-session | Sweeps the whole conversation in one deliberate pass |
| `save-session-to-worklog` | Explicit, end-of-session | Writes the chronological worklog (`raw/work-logs/`), NOT the wiki |
| `vault-init` | One-time | Scaffolds a new vault + registers it |

`save-to-vault` and `save-session-to-worklog` are complementary: the worklog records *what you did* (for standups/invoicing); the vault records *what you learned* (cross-linked domain knowledge). Running both at session end is a reasonable habit.
