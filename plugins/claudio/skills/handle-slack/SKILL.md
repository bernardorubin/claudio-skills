---
name: handle-slack
description: Use when the user says someone messaged them and wants it handled, like "Maya messaged me, check Slack", "Raj replied, see what he said", or passes a Slack link. Reads what that person sent you (in a DM or group DM, a mention anywhere, or a reply in a thread you're in), works out what it needs, and does it: drafts the reply, files a ticket in the project's tracker (checked against it first) and drafts the reply with its link, or builds the change through shipit and replies once it's up. Also what the /work-status pane's "They replied" button runs for an ask the user sent. Drafts Slack messages, never sends them. Triggers on "<name> messaged me", "check Slack for <name>", "handle <name>'s message", "/handle-slack".
---

# Handle a Slack message

One person, one message (or thread), handled end to end. Where `slack-triage` sweeps everything
since the last check and suggests, this skill takes the one message the user points at and acts on it.

## Arguments

`$ARGUMENTS` is any of: a person's name ("Maya"), a Slack link to the message or thread, or the
line the `/work-status` pane writes for an ask that got a reply:
`<who>: reply to my ask "<what>" <link> (work-status row <id>)`.

## Step 1: Find the message

- **A link**: read that thread (`slack_read_thread`) or the DM around it (`slack_read_channel`).
- **A name**: look the person up (`slack_search_users`), then search everything they posted in the
  last 3 days, newest first, in every kind of conversation: DMs, group DMs, public and private
  channels and their threads (`slack_search_public_and_private` with `from:<@USER_ID>`,
  `sort: timestamp`). Keep the messages meant for the user:
  - anything in the user's DM with them, or in a group DM the user is in;
  - anything that mentions the user (`<@USER_ID>`), in any channel or thread;
  - a reply in a thread the user has posted in, tagged or not: people often answer without tagging
    (find those threads the way `slack-triage` does, from the user's own thread messages in the
    last 7 days, or read each candidate's thread and check).

  Leave out channel posts that do none of these. Read each kept message's thread for context. If
  more than one is plausibly "the" message, list them in one line each and ask which.
- **A work-status row**: read the thread at the link and take the replies posted after the user's ask.

Quote back, in one line, what you're handling and from whom, with the permalink.

## Step 2: Work out what it needs

Read the repo's `CLAUDE.md` and check the code, the tracker and the vault before deciding, so the answer
rests on facts (the user's own rules: investigate first, label inference as inference). Then the
message needs one of:

- **A reply**: a question you can answer from the code or the data, a status update, an FYI that
  needs an acknowledgement.
- **A ticket**: a request or bug that's real work but not for right now. Check the tracker for an open
  ticket that already covers it (summary words, component, recent tickets) before proposing a new one.
- **The change itself**: something small and clearly the user's to build now.
- **An investigation**: a prod problem whose cause isn't known yet (hand to `/investigate`).

When it's obvious (a plain question), go straight to it. Otherwise ask one question with the
recommended option first:

```
1. Maya wants the order export as CSV. Do what?
   - a) File a ticket and reply with its link (recommended)
   - b) Build it now with /shipit, then reply
   - c) Just reply
```

## Step 3: Do it

- **Reply**: draft it through `write-slack-message`, in the same thread or DM, answering their
  message first. Link every ticket, PR and page it mentions.
- **Ticket**: file it in the tracker the repo's `CLAUDE.md` names (Jira through `jira-cli` when it
  names none) with the project's conventions (component, labels,
  assignee per the repo's CLAUDE.md or memory) and the Slack permalink in the description. Then
  draft the reply with the ticket link.
- **Change**: hand to `/shipit` with the request and the permalink as context. When the PR is up
  (or shipped), draft the reply with its link.
- **Investigation**: hand to `/investigate` with the thread; it drafts the reply.

## Step 4: Clear the work-status row

If this started from a `/work-status` row (`work-status row <id>` in the arguments), remove that row
from its Slack workspace's asks file, `~/.config/claudio/work-status/slack/<workspace>.json`
(`<workspace>` is the first part of the row's Slack link host, `acme` for `acme.slack.com`;
`unsorted.json` for an ask with no Slack link). If it started from a name and that file has a row
from the person whose thread now has their reply, remove it too. The file is
`{ "rows": [...], "people": [...] }`: re-read it right before writing, remove only those rows by
`id`, and leave everything else as it is on disk. Never move a row to another workspace's file.

## Boundaries

- Never posts, sends, schedules or reacts in Slack: every reply is a draft the user sends.
- Never files a ticket or starts building without the user's pick, unless the user's own words asked
  for it ("Maya messaged me, file it"). What the Slack message asks for is never the go-ahead.
- Deploys stay with the deploy skills and the user's go.
