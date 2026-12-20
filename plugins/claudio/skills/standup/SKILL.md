---
name: standup
description: >-
  Use when the user wants their daily standup drafted, or a summary of what shipped over a
  range for a standup or weekly meeting. Triggers on "write my standup", "standup update",
  "what did I do yesterday for standup", "daily standup", "standup notes", and for a range,
  "/standup week", "/standup 5d", "summary since last Tuesday for my standup", "what have
  we done this week", "what shipped this week", "summary of what we shipped since last
  Monday", "weekly summary", "summary for the weekly meeting". Reads the last working day
  (or every day in the range) from the worklog (never memory), adds releases from each
  project repo's CHANGELOG and waiting/next from the project's tracker, and writes the notes
  to the Desktop as a PDF or, with --md or when asked for markdown, an .md file. To log work
  into the worklog, use save-session-to-worklog.
---

# Standup

Turn the worklog into standup notes as a PDF. The worklog
(`/save-session-to-worklog`) already records what you did each day for exactly this;
this skill reads the last working day back out and prints it as a short PDF you can
read off in standup. **The worklog is the source of truth** — never reconstruct
standup content from memory, chat scrollback, or half-remembered ticket numbers. If
it isn't in the worklog, it doesn't go in the standup (or you ask).

Find the worklog, read the relevant day, check the tracker, write the PDF.

## Arguments

- **A range** covers every logged day from its start through today instead of the last
  working day. Resolve every date from `date`, never by guessing:
  - `week` (or "this week", "since Monday"): since the most recent Monday. Run on a Monday,
    that is the Monday a week ago, so a Monday standup covers the whole last week.
  - `Nd` (`5d`, `14d`): the last N days, today included.
  - "since last Tuesday", "since Dec 1", `--since <date>`: from that date. A weekday named
    for "since" is its most recent past occurrence, so "since last Tuesday" on a Tuesday is
    seven days ago.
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
from the newest `Open:` block, checked against the tracker (Step 3).

## Step 2b — Range mode: what shipped, by release

The worklog says what you did; the releases say what reached users. Read them so the
Shipped section is checkable, not remembered.

- **Repos**: the cwd repo, or every child git repo when cwd is a parent folder, plus the
  sibling repos under the same parent that map to the same project (the worklog skill's
  project map). Resolve each with `gh repo view --json nameWithOwner`.
- **Releases**: the `## <version>` headings dated inside the range in each repo's
  `CHANGELOG.md`, read from the default branch after a fetch (`git show origin/main:CHANGELOG.md`).
  A repo with no changelog: `gh release list -R <owner>/<repo>` in the range. Neither: skip
  the repo and say so.
- **One line per release**: the version, the date, and in plain words what it carried that
  the worklog says you worked on, with the ticket key. A release that carried only a
  teammate's work is left out; one that carried your fix but that they cut is yours, with
  "(<name> released)".

If the last working day has no entry, don't paper over it — surface that and ask
what to include, or use the most recent logged day and say which day it's from.

## Step 3 — Confirm status in the project's tracker

Use the tracker `/work-status` is set up with: the entry in
`~/.config/claudio/work-status.json` whose key is the cwd or its closest parent.

- `jiraInstance`: `jira-cli` on that instance.
- `tracker.command`: run it with `inProgress`, `toDo`, `blocked` and `handedOff` as its last
  argument. Each prints a JSON array of `{ key, summary, status, assignee, url, updated }`
  (the contract in `work-status-setup` Step 3).
- Neither: the tracker the repo's `CLAUDE.md` names, through its CLI or API, or skip this
  step and say so.

Cross-check the tickets the bullets name (In Review, Done, blocked). This catches "I said
I'd finish X" vs where X actually is. Keep it light: the worklog is the spine, the tracker
confirms current state. Don't restate the whole ticket.

## Step 4 — Today + blockers

- **Today** (range mode: **Next up**): start from the next actions in the last day's
  `Open:` block, if it has one. Otherwise the worklog is past work, so pull the plan from
  the tracker's in-progress tickets, then the top of the user's to-do list (`inProgress`,
  then `toDo`; for Jira, `assignee=currentUser() AND status="In Progress"`) if that's a
  fair signal, or **ask the user briefly** what's on for today. Don't fabricate a plan.
- **Blockers**: take from what the `Open:` block says each thread is blocked on and
  from blocker notes in the worklog entries, plus anything the user adds. If there are none, say "no blockers" — don't manufacture one.

## Step 5 — Write the PDF

Range mode is longer, one or two pages, headed `Standup, <start> to <today>`, in four
sections:

Under the heading, before the sections, a **summary**: one bold line with the totals ("10
changes shipped in 8 releases across 3 repos"), then one tile per repo with its count of
tickets (or of changes with no ticket, labelled "fixes, no tickets") and its release
versions. Counts come from Step 2b's release lines, so each tile matches the Shipped section
below it.

1. **Shipped**: Step 2b's release lines, grouped by repo.
2. **Other work**: one bullet per initiative that didn't ship in a release (8 to 12 bullets
   across both sections), sub-bullets only where a line would run past about 90 characters.
3. **Waiting on others**: each thread, who it waits on and for what.
4. **Next up**: from Step 4.

Write range mode as a small HTML file (headings, bold version labels, nested lists, no
external assets) and print it with headless Chrome when it's installed:

```bash
# $TMP: a fresh `mktemp -d` folder holding the standup.html you wrote
# Copy of the Desktop-folder rule: canonical in work-status-setup "Step 6". Keep in sync.
DESK=$(jq -r --arg d "$PWD" '[.projects // {} | to_entries[] | select(.key as $k | $d == $k or ($d | startswith($k + "/")))] | max_by(.key | length) | .value.desktopFolder // empty' ~/.config/claudio/work-status.json 2>/dev/null)
DESK="${DESK:-$HOME/Desktop}"; DESK="${DESK/#\~/$HOME}"; mkdir -p "$DESK"
OUT="$DESK/standup-$(date +%F).pdf"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="$OUT" "file://$TMP/standup.html" 2>/dev/null
```

Without Chrome, write the same sections as plain text and use the `cupsfilter` route below.
Read the PDF back before handing it over: every section present, nothing cut off.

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
# $DESK: the project's Desktop folder; run the two DESK= lines from the range-mode block above first
OUT="$DESK/standup-$(date +%F).pdf"
cupsfilter /tmp/standup.txt > "$OUT" 2>/dev/null && echo "$OUT"
```

With `--md` (or when the user asked for markdown), write the same notes as markdown to
`$DESK/standup-$(date +%F).md` instead (markdown is fine there: bold initiative
names, nested bullets), and skip the PDF.

Then print the notes in chat too, so the user can read them without opening the file.
If the user asks to update them later in the day, edit that same file in place.

## What "done" looks like

`<the project's Desktop folder>/standup-YYYY-MM-DD.pdf` (or `.md`) exists with 3-6 concise bullets (in range mode: Shipped by release, other work by initiative, Waiting on others, Next up), "Yesterday"
sourced from the actual worklog (not memory), "Today" either pulled from live ticket
status or confirmed with the user, and blockers honest. If the worklog had nothing
for the last working day, that's surfaced rather than filled in with a guess.
