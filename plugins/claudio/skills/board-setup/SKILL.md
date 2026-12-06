---
name: board-setup
description: Use when the user wants claudio's /board pane set up for the current project, or presses the board's "Set up this project" button. Asks which GitHub owners' PRs to show, which tracker (a jira-curl instance, or none) and which board link to open, then writes the project's entry in ~/.config/claudio/board.json. Triggers on "/board-setup", "set up the board for this project", "configure the board here".
---

# Board setup

`/board` reads its settings for the project the session is in from `~/.config/claudio/board.json`:

```json
{
  "projects": {
    "/Users/you/apps/acme": {
      "jiraInstance": "acme",
      "githubOwners": ["acme-org"],
      "boardUrl": "https://acme.atlassian.net/secure/RapidBoard.jspa?rapidView=12",
      "boardName": "Jira Web Board",
      "slackWorkspace": "acme",
      "people": ["Sam Lee"]
    }
  }
}
```

This skill writes that entry by asking a few questions, so nobody edits the file by hand. Ask
them one round at a time, each as a numbered question with lettered options and the recommended
one first, so the user can answer "1a".

## Step 1: The folder

Use the session's project folder (its working directory). If that folder holds several repos
(a parent like `~/apps/acme` with `api/` and `web/` inside), keep the parent: the board matches
any folder below it. Say which folder you'll set up in one line.

## Step 2: Whose PRs

Collect GitHub owners from the remotes of the folder and of each direct subfolder that is a git repo:

```bash
for d in "$FOLDER" "$FOLDER"/*/; do git -C "$d" remote -v 2>/dev/null; done | grep -oE 'github\.com[:/][^/ ]+' | sed 's#.*[:/]##' | sort -u
```

Offer what was found (all of them recommended), each one alone, and "every repo" (leave
`githubOwners` out).

## Step 3: Which tracker

Run `jira-curl list` and offer each instance, plus "no tracker". If the user names another tool
(Docket, Linear, GitHub Projects), say the board reads only Jira for now: it will show PRs and
Slack asks, and the board link in Step 4 can still open that tool.

## Step 4: The board link

With a Jira instance, list its boards and offer them, the one for the user's team first if the
names make it obvious:

```bash
jira-curl <instance> GET '/rest/agile/1.0/board?maxResults=50' | jq -r '.values[] | "\(.id)\t\(.name)\t\(.location.projectKey // "")"'
jira-curl <instance> GET /rest/api/3/serverInfo | jq -r .baseUrl
```

The link is `<baseUrl>/secure/RapidBoard.jspa?rapidView=<id>`, which Jira redirects to the board
in either kind of project, and `boardName` is `Jira <board name>` ("Jira Web Board"): the pane's
button reads "Open Jira Web Board". Without Jira, ask for the URL of the board the team uses (a
Docket board, a GitHub project) and a short name for it ("Docket board"), or none.

## Step 5: Slack workspace and people

The board's person pickers (Review & promote, Handle a message) list the people you've messaged
lately. To keep another project's people out, set the project's Slack workspace: list the hosts in
the drafts' links and offer them.

```bash
grep -rhoE 'https://[a-z0-9.-]+\.slack\.com' ~/Desktop/slack-drafts | sort | uniq -c | sort -rn
```

`slackWorkspace` is the host's first part (`grid-happyring` for `grid-happyring.enterprise.slack.com`).
Then ask, optionally, for people the pickers should always list (`people`: names as Slack shows them).

## Step 6: Write it

Read `~/.config/claudio/board.json` (create it as `{ "projects": {} }` if missing), set
`projects["<folder>"]` to the answers, leave every other project as it was, and write it back
with two-space indentation. Show the entry you wrote.

Then tell the user to press **Refresh** on the board (or run `/board`) to see it.

## Boundaries

- Writes only `~/.config/claudio/board.json`, and only the one project's entry.
- Never changes a jira-curl instance or its credentials: if `jira-curl list` shows none and the
  user wants Jira, point them at `jira-curl init <name>` and stop there.
