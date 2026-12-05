---
name: vault-cleanup
description: >-
  Use when the user asks to clean up, tidy or prune the project's registered knowledge
  vault: fix the mechanical lint, strip status that crept into pages, correct stale
  claims in recently changed pages, and propose pages to prune, merge or archive.
  Triggers on "clean up the vault", "vault cleanup", "tidy the wiki", "prune the vault",
  "run the vault cleanup", "/vault-cleanup". Run by hand, never on a schedule. For a
  report with no fixes, use vault-keeper's lint mode ("lint the wiki").
allowed-tools: Read, Write, Edit, Agent, Bash(jq:*), Bash(cat:*), Bash(test:*), Bash(ls:*), Bash(date:*), Bash(grep:*), Bash(find:*), Bash(git:*), Bash(python3:*), Bash(sort:*), Bash(jira-curl:*)
---

# Vault Cleanup

A deliberate maintenance pass over a vault's `wiki/`. Where `vault-keeper`'s lint mode only
reports, this skill **fixes what is safe to fix** and **asks before anything destructive**.
It is run by hand when the user wants it; nothing schedules it.

Scope is `wiki/` only. Never touch `raw/` (worklogs live there).

`$SKILL_DIR` below is this skill's directory (the one holding this SKILL.md). `$VAULT` is
the path Step 1 resolves; shell state doesn't carry between calls, so substitute the
literal path in later commands.

## Arguments

- `--dry`: report only. Run the script without `--fix`, list what Steps 4 to 6 would
  change, write nothing.

## Step 1 — Resolve the vault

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

No vault: say so in one line, offer `/vault-init`, and stop.

## Step 2 — Read the vault's rules

Read `{vault}/CLAUDE.md` in full. **If it has its own cleanup section, that section is the
procedure and wins** wherever it differs from the steps below (which tracker to check,
which folders stay out of the index, what counts as status). The steps here are the
default for a vault that doesn't spell one out.

Find the last cleanup: the newest `lint` entry in `{vault}/wiki/log.md` that mentions a
cleanup (`grep '^## \[.*\] lint .*cleanup' "$VAULT/wiki/log.md" | tail -1`); a plain lint
report doesn't count. Its date is the "since" for Steps 4 and 5. No such entry means a
first cleanup: cover the whole wiki.

## Step 3 — Mechanical fixes

**Start from a clean tree**, so every fix is one `git diff` away from review and one
`git checkout` away from undone: if `git -C "$VAULT" status --porcelain` prints anything,
commit it first (`vault: pre-cleanup snapshot`). For a vault that isn't a git repo, say so
and ask before running `--fix`.

Use the vault's own `scripts/vault_maintain.py` if it has one (it carries that vault's
tweaks and finds its own `wiki/`; run it with the flags the vault's `CLAUDE.md` gives).
Otherwise use the copy bundled with this skill:

```bash
if [ -f "$VAULT/scripts/vault_maintain.py" ]; then
  python3 -I "$VAULT/scripts/vault_maintain.py" --fix
else
  python3 -I "$SKILL_DIR/scripts/vault_maintain.py" --wiki "$VAULT/wiki" --fix
fi
```

Run it once without `--fix` first and read what it would drop or rewrite; with `--dry`,
stop there.

It quotes invalid YAML frontmatter, unlinks `[[links]]` to pages that don't exist, rewrites
each index entry from its page's `summary:` (one short line), drops duplicate and dead
entries, and adds missing pages. Pass `--unlisted tickets,archive` (bundled copy) when the
vault's rules keep those folders out of the index. An entry whose page has no `summary:`
keeps its hand-written text. Read its report: it names every index entry it dropped or
rewrote, and collisions, missing frontmatter or summaries, and orphans are yours to judge
in Step 5. If it dropped or unlinked something that should have stayed, restore it from
`git -C "$VAULT" diff` before going on.

## Step 4 — Strip status that crept back in

Vaults keep status out: it lives in the tracker. In the pages changed since the last
cleanup (`git -C "$VAULT" log --since=<date> --name-only --pretty=format: -- wiki/ | sort -u`),
remove Status blocks, status histories, "next steps", child-ticket status lists, QA
pass/fail logs and dated progress diaries. Keep decisions, rationale, gotchas and how
things work. A ticket page keeps one link to its ticket for live status.

## Step 5 — Content review

Read every page changed since the last cleanup **in full**, plus any page whose summary
disagrees with its body. Fix surgically (Edit, not a rewrite):

- dates that have passed, hosts that are dead, people who left (reroute the present tense)
- dated updates stacked under an old line: replace the old line, git keeps the history
- summary vs body mismatches (the summary is what the index shows)
- contradictions between pages: add the vault's Conflict block and fix every place the
  wrong claim is stated as fact

**Verify before changing a claim**: check it against the code, the tracker or the
dashboard. What you can't verify stays in place, marked `(unverified)`. Bump
`last_updated` on each page you edit.

For many pages, split the review across parallel subagents by folder. Give each one the
literal path of its page list and its batch number in the prompt, tell it to read every
page in full, and tell it not to touch `index.md`, `log.md`, `raw/` or other batches'
pages. A subagent's report is a claim: check its edits against `git -C "$VAULT" diff`.

## Step 6 — Prune, merge and archive candidates (ask first)

Look for:

- **Closed-ticket pages with nothing durable**: pull live status for the ticket pages
  from the tracker the vault's `CLAUDE.md` names; a done ticket whose page only restates
  the ticket or PR is a prune candidate.
- **Pages about retired systems**: candidates for `wiki/archive/`.
- **Near-duplicates**: two pages covering one topic.

List each with its reason and where its durable facts would go, as a numbered list, and
**wait for the user's yes**. Never delete, merge or archive on your own. On a yes: fold
the durable facts into the right concept, playbook or integration page first, then
`git rm` the page or `git mv` it into `wiki/archive/`. An archived page gets
`> **Archived YYYY-MM-DD**: <what was retired>. History, not current guidance.` under its H1.

## Step 7 — Close out

1. Re-run Step 3 (summaries and links changed).
2. Append one milestone line to `{vault}/wiki/log.md`:
   `## [YYYY-MM-DD] lint | cleanup | <n> pages edited, <n> pruned, <n> archived`
3. Sync the vault to its remote (git-backed vaults only; push without asking, it is the
   vault's own repo):

<!-- Copy of the vault git-sync block — canonical lives in vault-keeper hard rule 6. Keep in sync (see repo CLAUDE.md "Shared vault plumbing"). -->
```bash
# $VAULT was resolved in Step 1. Always use `git -C "$VAULT"`, never cd.
if git -C "$VAULT" rev-parse --git-dir >/dev/null 2>&1 \
   && git -C "$VAULT" remote get-url origin >/dev/null 2>&1; then
  if [ -n "$(git -C "$VAULT" status --porcelain)" ]; then
    git -C "$VAULT" add -A
    git -C "$VAULT" commit -q -m "vault: cleanup <short summary>"
  fi
  BRANCH="$(git -C "$VAULT" rev-parse --abbrev-ref HEAD)"
  git -C "$VAULT" pull --rebase origin "$BRANCH"   # sync teammates first
  git -C "$VAULT" push origin "$BRANCH"
fi
```

On a `pull --rebase` conflict, union-merge (keep both sides) per the
[[vault-resolve-conflicts]] skill, then continue and push.

## Step 8 — Report

Short, in the reply only (no report file anywhere): pages edited (one line each,
`path: what changed`), what was pruned, merged or archived, the candidates still waiting
on a yes, and anything left `(unverified)`.

## Relationship to other skills

| Skill | Does |
|---|---|
| `vault-keeper` lint mode | Reports problems, fixes nothing |
| **`vault-cleanup`** | Fixes the safe ones, asks before pruning, merging or archiving |
| `save-to-vault` | Files a session's findings into the wiki |
| `vault-resolve-conflicts` | Union-merges git conflicts in vault files |
