---
name: initiative-status
description: >-
  Use when the user asks where a named initiative, epic or project channel stands across
  the team, not just this session: "where are we on the self-pay transition", "check the
  #launch channel, do we need to promote, what's next, what's missing", "status of
  PM-262", "where are we on the landing page work". Reads the Slack channel, the
  tracker's tickets and the PRs, checks what is actually on production, names who is
  waiting on whom (asks to the user first), then drafts the channel update. Read-only;
  drafts Slack, never sends. For everything asked in this one session, use
  session-status.
---

# Initiative status

The user names a piece of work that spans people and days: a Slack channel, an epic, a
ticket, or just a name. Answer three questions with evidence: **does anything need
promoting, what's next, what's missing**, then draft the update for the channel.

Conductor: tickets through `jira-cli` (or the tracker the repo's `CLAUDE.md` names),
PRs through `gh` (always `-R <owner/repo>`), the update through `write-slack-message`,
a promotion through `promote-to-prod`.

## Step 1: Find the initiative

From the user's words, find every anchor that exists:
- **Channel**: `slack_search_channels` (public and private) by the initiative's words.
- **Epic or tickets**: a key the user gave, keys pinned or named in the channel, or a
  tracker search on the initiative's name. List the epic's children.
- **Vault**: a ticket or project page for it (read as a map of where to look, never as
  evidence).

Say in one line what you found (channel, epic, ticket count). If nothing matches, ask.

## Step 2: Read what people said

Read the channel from its start or the last 3 weeks, whichever is shorter, and every
thread with replies. Pull out:
- **Open asks**, newest first: who asked whom for what, and whether anyone answered.
  Asks to the user come first; an ask the user never answered is usually the blocker.
- **Claims of done**: "shipped to production", "on staging", "QA passed", each with
  who said it and when.
- **Open questions** nobody resolved, and the dates people promised.

## Step 3: Check the claims against real state

Every claim from Step 2 is a hypothesis until checked:
- **Tickets**: current status and assignee of each one (one tracker call per ticket, or
  one JQL search).
- **PRs** named in the channel or on the tickets: state, merged into which branch, and
  whether the merge reached the production branch (`git branch -r --contains <sha>` or
  the promotion PR).
- **Production**: is the feature reachable there? Look for gates in code (environment
  checks, flags, `notFound()` on production) and hit the URL (`curl -s -o /dev/null -w
  "%{http_code}"`). A merged PR behind a production gate is not live.
- **The concrete blocker**: when an ask names a record (a product variant, an env var,
  a dashboard setting), open it and read its state instead of assuming it's undone.
  An access block here stops and asks, as the user's CLAUDE.md says.

## Step 4: Report

Lead with the verdict in one or two sentences: whether anything needs promoting now,
and the one thing the work is waiting on. Then, short:

- **Where it stands**: one line per piece, with its owner and links.
- **What's missing before launch**: everything between today and the first real use on
  production, including gates in code and production config.
- **Next**: what the user does next, in order.

Label anything not checked as inference. Every ticket, PR and page is a link.

## Step 5: Draft the channel update

If the user wants the channel told (or asked "give an update"), draft it through
`write-slack-message`, posted in that channel, answering the newest open ask to the
user first. Tag only the people who must act. When the user's own step (Step 3's
blocker) can be done now, offer to do it first so the update can say it's done.

## Boundaries

- Read-only on tickets, code and consoles. A blocker the user can clear is offered,
  not done, unless the user says to.
- Never promotes; offer `promote-to-prod` when Step 3 finds merged work waiting.
- Never sends Slack.
