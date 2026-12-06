---
name: assign-next
description: Use when the user wants a teammate given their next work, like "assign Sam his next tickets", "what should Sam pick up next", "draft a message for Sam about his next tickets", or picks a person in the /work-status pane's "Assign next to" dropdown. Reads the teammate's queue in the project's tracker, proposes the next tickets for them, assigns the ones the user picks, and drafts the Slack message with them linked. Drafts Slack messages, never sends them. Triggers on "assign next to <name>", "give <name> his next tickets", "what's next for <name>", "/assign-next".
---

# Assign a teammate their next work

The user hands a teammate their next tickets often enough that it's worth one command: look at what
they have, pick what's next, assign it, tell them. `/review-and-promote` ends the same way after a
review; this is the same step on its own.

## Arguments

`$ARGUMENTS` is the teammate's name ("Sam"), optionally with how many tickets to give ("Sam 2") or
the ticket keys the user already chose ("Sam ACME-12 ACME-14"). Read the repo's `CLAUDE.md` first
for the ticket tracker (Jira through `jira-cli` when it names none), the board the team works from,
and who takes which kind of work (the user's memory may say it too, like "simple UI fixes go to Sam").

## Step 1: Find the person

Look the teammate up in the tracker (in Jira, `/rest/api/3/user/search?query=<name>` through
`jira-cli`; never an accountId from memory) and, with the Slack MCP connected, in Slack
(`slack_search_users`) for the DM to write in. If a name matches several people, ask which.

## Step 2: Read their queue

- **Already theirs**: their open tickets, in progress and not started, in the tracker's order. In
  Jira: `assignee = "<accountId>" AND statusCategory != Done ORDER BY Rank`.
- **Up for grabs**: the not-started, unassigned tickets on the team's board, in rank order, that fit
  what this person takes. In Jira:
  `project = <KEY> AND assignee is EMPTY AND statusCategory = "To Do" ORDER BY Rank`, narrowed by
  the board's component or label when the `CLAUDE.md` names one.

Drop candidates that aren't ready: blocked by another ticket, waiting on a product decision or a
design that isn't there, or missing what's needed to start (the ticket says so, or its comments do).

## Step 3: Propose

If the user already named the tickets, skip to Step 4. Otherwise list what's already theirs in one
line, then propose the next ones (two by default, or the count the user gave) as a numbered list,
recommended first, each with one line on why it fits them:

```
Sam has ACME-7 in progress and nothing queued. Assign him:
1. ACME-12 Fix the cart badge count (small UI fix, design ready)
2. ACME-14 Footer links on mobile (UI, no blockers)
   - a) both (recommended)
   - b) only 1
   - c) other tickets (name them)
```

## Step 4: Assign

Assign each picked ticket to them through the tracker (in Jira, `PUT /rest/api/3/issue/<KEY>/assignee`
with their `accountId`), then re-read each ticket and confirm the assignee took: a wrong call can
answer success and change nothing. Don't move a ticket's status; they start it when they pick it up.

## Step 5: Draft the message

Draft it through `write-slack-message`, in their DM (or the thread the user is in with them),
opening with the ask: the tickets, each linked with a few words on what it is, in the order to do
them, plus anything they need to start (a Figma link, assets already shared, who to ask). Tiny by
default, in the user's voice.

## Boundaries

- Assigns only the tickets the user picked or named.
- Never sends Slack: the message is a draft.
- Never moves a ticket's status, reprioritizes the board, or unassigns someone else's ticket.
