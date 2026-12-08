---
name: standup
description: >-
  Use when the user wants their daily standup drafted. Triggers on "write my standup",
  "standup update", "what did I do yesterday for standup", "daily standup", "standup
  notes", and for a range, "summary since last Tuesday for my standup", "what have we
  done this week". Reads the last working day (or every day since a date) from the
  worklog (never memory) and writes short standup notes to the Desktop, as a PDF or,
  with --md or when asked for markdown, an .md file. To log work into the worklog, use save-session-to-
  worklog.
---

# Standup

Turn the worklog into standup notes as a PDF. The worklog
(`/save-session-to-worklog`) already records what you did each day for exactly this;
this skill reads the last working day back out and prints it as a short PDF you can
read off in standup. **The worklog is the source of truth** — never reconstruct
standup content from memory, chat scrollback, or half-remembered ticket numbers. If
it isn't in the worklog, it doesn't go in the standup (or you ask).

Find the worklog, read the relevant day, optionally check Jira, write the PDF.

## Arguments

- **A range**: "since last Tuesday", "since Dec 1", "this week", `--since <date>`. Covers
  every logged day from that date through today instead of the last working day. Resolve
  relative days from `date`, never by guessing (a weekday named for "since" is its most
  recent past occurrence, so "since last Tuesday" on a Tuesday is seven days ago).
- `--md`, or the user asking for markdown: write `.md` instead of the PDF (Step 5).

## Step 1 — Find the worklog (same source as the worklog skill)

Resolve the worklog location exactly as `/save-session-to-worklog` does: vault-aware
if the project is registered, else `~/Desktop/`.

<!-- Copy of the vault-registry resolver — canonical lives in vault-keeper Step 1. Keep in sync (see repo CLAUDE.md "Shared vault plumbing"). -->
```bash
DIR="$(pwd)"
VAULT=""
if [ -f ~/.config/claudio/vaults.json ]; then
  while [ "$DIR" != "/" ] && [ -z "$VAULT" ]; do
    VAULT=$(jq -r --arg d "$DIR" '.vaults[$d] // empty' ~/.config/claudio/vaults.json 2>/dev/null)
    DIR="$(dirname "$DIR")"
  done
fi
# Worklog file: {vault}/raw/work-logs/<user-slug>/{month}-{year}-{project}-worklog.md
# or ~/Desktop/{month}-{year}-{project}-worklog.md when $VAULT is empty.
```

Detect the project the same way the worklog skill does (project map, else cwd
directory name). The current month's file is the one to read. If no worklog file
exists for this project/month, say so and offer to run `/save-session-to-worklog`
first — don't invent a standup.

## Step 2 — Read the last working day

Get today's day-of-week from the system (`date "+%A, %B %-d"`) — never guess it.
Standup covers **the last working day** (yesterday, or Friday if today is Monday).
Find that day's heading in the worklog and pull its bullets verbatim-in-substance
(ticket IDs, PRs, what shipped, blockers noted). That's your "Yesterday" section,
grounded in what you actually logged. Leave out the day's `Open:` block here: those
threads aren't done, and Step 4 uses them.

**Range mode**: read every day heading from the start date through today, across the
month boundary into `archive/` when needed. Group the bullets by initiative (an epic, a
retirement, a dashboard, a teammate's reviews), not by day, and fold a thread that
moved across several days into one line saying where it ended. Take "Waiting on others"
from the newest `Open:` block.

If the last working day has no entry, don't paper over it — surface that and ask
what to include, or use the most recent logged day and say which day it's from.

## Step 3 — Optional: confirm status against Jira

If it adds signal, cross-check the tickets named in those bullets with `jira-cli`
(current status: In Review, Done, blocked). This catches "I said I'd finish X" vs
where X actually is. Keep it light — the worklog is the spine; Jira just confirms
current state. Look up ticket status, don't restate the whole ticket.

## Step 4 — Today + blockers

- **Today**: start from the next actions in the last day's `Open:` block, if it has
  one. Otherwise the worklog is past work, so pull the plan from
  in-progress/assigned Jira tickets (`jira-cli`, `assignee=currentUser() AND
  status="In Progress"`) if that's a fair signal, or **ask the user briefly** what's
  on for today. Don't fabricate a plan.
- **Blockers**: take from what the `Open:` block says each thread is blocked on and
  from blocker notes in the worklog entries, plus anything the user adds. If there are none, say "no blockers" — don't manufacture one.

## Step 5 — Write the PDF

Range mode is longer: one bullet per initiative (8 to 12), sub-bullets only where a
line would run past about 90 characters, and a last "Waiting on others" bullet. Its
heading is `Standup, <start> to <today>`.

Daily mode: keep it tight: **one line per bullet, 3-6 bullets total**, and no bullet longer than
about 90 characters (it's speaking notes, not a status report). Ticket key + what
moved, no filler, no preamble. Plain text — no markdown syntax, it renders literally.

Shape:

```
Standup — <Weekday, Month D>

Yesterday
- <what actually shipped, from the worklog, with ticket keys>

Today
- <plan, from in-progress tickets or the user>

Blockers
- <from worklog / user, or "none">
```

Write that to a temp `.txt`, then convert with macOS's built-in `cupsfilter`:

```bash
# ponytail: cupsfilter is built into macOS — no pandoc/reportlab/Chrome needed
OUT=~/Desktop/standup-$(date +%F).pdf
cupsfilter /tmp/standup.txt > "$OUT" 2>/dev/null && echo "$OUT"
```

With `--md` (or when the user asked for markdown), write the same notes as markdown to
`~/Desktop/standup-$(date +%F).md` instead (markdown is fine there: bold initiative
names, nested bullets), and skip the PDF.

Then print the notes in chat too, so the user can read them without opening the file.
If the user asks to update them later in the day, edit that same file in place.

## What "done" looks like

`~/Desktop/standup-YYYY-MM-DD.pdf` (or `.md`) exists with 3-6 concise bullets (8 to 12 grouped by initiative in range mode), "Yesterday"
sourced from the actual worklog (not memory), "Today" either pulled from live ticket
status or confirmed with the user, and blockers honest. If the worklog had nothing
for the last working day, that's surfaced rather than filled in with a guess.
