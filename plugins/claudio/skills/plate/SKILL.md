---
name: plate
description: Use when the user wants a list or doc of all open work in the current project, like "what's on our plate", "what's next / left over?", "prepare me a doc of all our tickets", "what's on my plate and Sam's", or "anything unsolved?". Covers their own tickets, a teammate's, requests people sent that are still unanswered or unsolved, and what waits on someone else. Read-only. Triggers on "plate", "what's left", "all open tickets", "/plate".
---

# Plate

One doc of everything open in this project, highest first, every item linked, so the user can
pick what's next. A list built from the tracker alone misses half of it: a teammate's queue,
and asks that came in on Slack and never became a ticket. This skill reads four sources and
builds one list from all of them.

Read-only: it changes no ticket, sends no message and assigns nothing. What it finds that needs
doing goes into the doc and the reply.

## Arguments

`$ARGUMENTS` may name teammates ("Sam", "Sam and Lee"). The teammates are those names plus the
names in the project's `people` setting (Step 1) who hold open tickets in the user's main
tracker project. When a name matches more than one person in the tracker, ask which. With no
names and no `people`, the doc covers the user's plate only. Say in one line whose plates are
in the doc.

## Step 1: Settings

Read the project's entry in `~/.config/claudio/work-status.json`: the entry whose key is the
working directory or its closest parent. It gives the tracker (`jiraInstance`, `jiraMcp`, or
`tracker.command`), `githubOwners`, `slackWorkspace` and `people`. With no entry, use the
tracker the repo's `CLAUDE.md` names, else Jira through `jira-cli`, and say which one you used.

## Step 2: Tickets, read live

Read every status now from the tracker. A status from the worklog, the vault or this
conversation is a claim until the tracker confirms it.

- **The user's**: every open ticket assigned to them, in every project and board, not only the
  main one. In Jira, the query string goes URL-encoded inside the quoted path
  (`/rest/api/3/search` without `/jql` is gone):

  ```bash
  jira-curl <instance> GET '/rest/api/3/search/jql?jql=assignee%3DcurrentUser()%20AND%20statusCategory!%3DDone%20ORDER%20BY%20priority%20DESC%2Cupdated%20DESC&fields=summary,status,priority,project,issuetype,updated,parent&maxResults=100'
  ```

  With a tracker command, run its `inProgress`, `toDo`, `blocked` and `handedOff` lists.
- **Each teammate's**: look the person up in the tracker (in Jira, `/rest/api/3/user/search`;
  never an id from memory) and run the same query with their id.

## Step 3: Open threads with no ticket

Read the `Open:` block of the newest day in the user's worklog for this project; older days'
blocks are superseded. The worklog is where `save-session-to-worklog` writes it:
`{vault}/raw/work-logs/<user-slug>/<month>-<year>-<project>-worklog.md` when the project is in
`~/.config/claudio/vaults.json` (the slug is the local part of `git config user.email`, and
other people's folders beside it are not the user's), else
`~/Desktop/<month>-<year>-<project>-worklog.md`. Each thread there (waiting on a person, a secret to add, a
promotion, a reply) gets checked against the tracker, GitHub or Slack before it goes in the
doc. A thread that turns out closed goes on the "Closed since the last list" line.

## Step 4: Requests from people

With the Slack MCP connected, find what reached the user in the last 7 days the way
`slack-triage` Step 1 does (mentions, DMs and group DMs, replies in threads they're in), and
skip bots. Search in the default detailed format: the concise one drops the permalinks. Keep
every message that asks the user, or the user and others, for something. Read its thread and
search the tracker for a ticket filed for it, then file it by who holds the next step:

- Nobody: the user answered and nothing is owed. Drop it.
- The user: no reply yet, or the user answered with a promise or an answer that needs their
  go-ahead. It goes in Requests not solved yet ("no reply, no ticket", "promised a fix",
  "answered Dec 19, needs her go-ahead").
- Someone else: the user asked something back, or the ask became a ticket another person owns.
  It goes in Waiting on someone else ("waiting on her SMS link, asked Dec 19", "Nick's HPY-12").

Each one gets who, the ask in a few words, the date and the message's permalink copied from
the tool result. Without the Slack MCP, write "Slack not checked" in the doc instead of the
section.

## Step 5: Open PRs

For each owner in `githubOwners`, list every open PR and attribute it by its author:
`gh search prs --owner <owner> --state open --json number,title,url,author,repository,updatedAt`.
A PR with a listed ticket's key in its title goes on that ticket's line. Any other open PR goes
to Waiting on someone else under its author, with what it waits on (a review, a secret, a merge).

## Step 6: Write the doc

<!-- Copy of the Desktop-folder rule: canonical in work-status-setup "Step 6". Keep in sync. -->
`<desk>` is the project's Desktop folder: the `desktopFolder` of its entry in `~/.config/claudio/work-status.json` (the entry whose key is the working directory or its closest parent), else `~/Desktop`; create it if it's missing.

Compare with the newest earlier doc for this project (`<desk>/<project>-open-work-*.md`):
keys that are gone or Done since then go on one "Closed since the last list" line, left out
when nothing closed. Then write
`<desk>/<project>-open-work-YYYY-MM-DD.md`, where `<project>` is the folder name, in this
shape. Leave out a section that has nothing in it.

```markdown
# <Project>: open work, <Weekday> <Mon D>

Ready to work, highest first:

- [KEY](url) (Priority, status): what it is in plain words. What it waits on, if anything.

On staging or in review, waiting on sign-off:

- [KEY](url): who signs off, and what happens after.

<Teammate>'s plate:

- [KEY](url) (Priority, status): what it is; its PR linked; what it waits on.
- One line saying what is queued for them after their current tickets, "nothing" included.

Requests not solved yet:

- <Person>, [KEY](url) if any: the ask. Its state: waiting on them for X ([asked <date>](permalink)), or no reply and no ticket.

Waiting on someone else:

- <Person>: the exact thing, and what it unblocks.

Medium backlog: [KEY](url), [KEY](url).

Low or unprioritized: [KEY](url), ... Epics: [KEY](url), ...

Closed since the last list: [KEY](url), ...

Other boards:

- [KEY](url): what it is, and "untouched since <date>" when not updated in 60 days.
```

Every item goes in exactly one section, the one for whoever holds its next step:

- **Ready to work**: the user's tickets they can act on now. Anything in progress goes here,
  whatever its priority; then High and Immediate to-dos. Order: High and Immediate first, in
  progress before to do, then most recently updated.
- **On staging or in review**: built and waiting on someone's sign-off: Ready for Review, Ready
  for QA, or its PR merged to a staging branch. When the tracker status says otherwise, show it:
  "(Jira: In Progress)".
- **<Teammate>'s plate**: tickets assigned to that teammate, except ones waiting on the user,
  which name the user ("waits on you adding the secret").
- **Requests not solved yet**: asks whose next step is the user's (Step 4).
- **Waiting on someone else**: anything whose next step is another person's, including the
  user's tickets that wait on someone. Name the person and the exact thing.
- **Backlog lines**: Medium tickets not started, then Low, Needs Prioritization and epics, as
  comma-separated links, not one line each.
- **Other boards**: tickets in projects outside the user's main one. An idea or parking-lot
  board gets one count line ("Seven ROCKS items in the parking lot").

Every ticket key, PR and Slack message is a markdown link: tracker keys use the instance's
browse URL, from `jira-curl list` or the tracker's own `url`. A weekday comes from `date`,
never from memory.

## Step 7: Hand it over

Send the file with `SendUserFile` (render) when the session has it, so it reaches a phone too.
Then reply in at most four lines: the path, and only what changes the user's next move:

- unanswered requests;
- a teammate with nothing queued;
- anything only the user can do (a secret, an approval, a decision).

## Common mistakes

- Listing only the main board: tickets on other projects stay invisible. Query every project.
- Taking "waiting on Tiffany" from the worklog as current: check the thread for a reply first.
- Calling a Slack ask "no ticket" without searching the tracker: the asker may have filed one
  and assigned it to someone else.
- Listing one item in two sections: pick the one for whoever holds its next step.
- Building a Slack permalink by hand: copy it from the search or read result.
- Filing, replying or assigning from here: suggest it in the reply, and let the user pick.
