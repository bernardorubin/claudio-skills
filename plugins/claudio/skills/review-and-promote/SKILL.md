---
name: review-and-promote
description: Use when a teammate hands over work for review, like "Sam messaged me, review his work and promote accordingly", or passes a teammate's PR or ticket. Finds what they sent, reviews it (posted on the PR), asks the user what to do (promote as is, fix the suggestions ourselves then promote, ask the teammate to fix them, or run a full review cycle), does it, and drafts the reply to the teammate saying what happened, whether it reached prod and what's next on their to-do. Triggers on "<name> messaged me, review and promote", "review Sam's PR and promote", "/review-and-promote".
---

# Review and promote a teammate's work

The loop the user runs when a teammate says "ready for review": review it, decide, act, tell them.
This is a conductor: `pr-review` reviews, `review-cycle` fixes, `promote-to-prod` ships,
`assign-next` picks their next tickets, `write-slack-message` drafts the reply. Don't reimplement any of them.

## Arguments

`$ARGUMENTS` is any of: the teammate's name ("Sam"), a Slack link to their message, PR URLs or
numbers, or a ticket key. Read the repo's `CLAUDE.md` first: base branch, merge method, promotion
ladder, who the teammate is, and the ticket tracker (Jira through `jira-cli` when it names none).

## Step 1: Find what they sent

- **A name** (what the `/work-status` pane's Review & promote picker passes): look in this order and stop
  at the first that names work.
  1. **Slack**: their latest messages to the user (DM and mentions, last 3 days, as `handle-slack`
     Step 1 does), for the PRs and tickets they say are ready.
  2. **The tracker**: their tickets waiting on review, and each ticket's PRs. In Jira, through `jira-cli`:
     `assignee = "<their accountId>" AND status in ("Ready for Review", "In Review", "Code Review") ORDER BY updated DESC`
     (adapt the status names to the project's workflow; look the accountId up with
     `/rest/api/3/user/search`). In another tracker, the same query through the API or CLI its
     `CLAUDE.md` describes.
  3. **GitHub**: their open PRs in the project's repos, newest first
     (`gh search prs --author <their login> --state open --owner <owner>`), preferring ones that
     request the user's review.

  Say which source it came from. If none names anything, say so and ask for the PR or ticket.
- **A Slack link**: read that message and take the PRs and tickets it names.
- **A ticket**: find its PRs (`gh pr list --search <KEY> --state open`, in the repos the CLAUDE.md lists).
- Read each PR (`gh pr view <n> -R <owner/repo>`, always with `-R`) and its ticket's acceptance
  criteria. Note CI state with `gh pr checks <n> -R <owner/repo>`.

Say in one line what you're reviewing: the PRs (linked), the ticket, CI state.

## Step 2: Review it

Run `pr-review <PR URL> --comment` on each PR (the URL carries the repo) (add `--lite` for a small diff), so the
review lands as one comment on the PR. Then check the change against the ticket's acceptance criteria.

## Step 3: Ask what to do

Give the verdict in one or two sentences, then one question, recommended option first. Recommend a)
when the review found nothing worth fixing, b) when what it found is small and mechanical, c) when
it's the teammate's design or a lot of work, and d) when it found several real problems.

```
1. #1084 is clean apart from two nitpicks; CI is green. Do what?
   - a) Promote as is (recommended)
   - b) Fix the suggestions ourselves, then promote
   - c) Ask Sam to fix them
   - d) Run a full review cycle, then promote
```

## Step 4: Do it

- **a)** `promote-to-prod` with the PRs, as the repo's ladder says.
- **b)** Fix the findings on the teammate's branch (or a follow-up branch if their branch isn't
  writable), run the gates, push, update the review comment (`review-cycle` does this loop), then
  `promote-to-prod`.
- **c)** Nothing to merge. The reply in Step 5 lists what to fix, linked to the review comment.
- **d)** `review-cycle` on each PR until clean, then `promote-to-prod`.

Whatever was picked, the user's pick is the go-ahead for that promotion. Nothing beyond it.

## Step 5: Reply to the teammate

Draft the reply through `write-slack-message`, in the thread or DM they wrote in, opening with the outcome:

- **Promoted**: what's live on prod (the release PR and ticket, linked) and what was changed on the
  way (the fixes we made, if b or d).
- **Not promoted**: what to fix, linked to the review comment, and that it goes out once that's done.
- **What's next for them**: run `assign-next` Steps 1 to 4 for them (read their queue, propose,
  assign what the user picks), and put its tickets in this reply rather than a second message. If
  the user doesn't want to assign anything now, name their next queued ticket, linked, or say they
  have nothing queued.

## Boundaries

- Never merges or promotes without the user's pick in Step 3.
- Never sends Slack: the reply is a draft.
- Database migrations, store releases and OTA updates stay with their owners and the user, as
  `promote-to-prod` says.
