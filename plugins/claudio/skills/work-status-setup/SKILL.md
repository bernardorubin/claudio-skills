---
name: work-status-setup
description: Use when the user wants claudio's /work-status pane set up for the current project, or presses the pane's "Set up this project" button. Asks which GitHub owners' PRs to show, which tracker the tickets come from (Jira through jira-curl or the Atlassian plugin's MCP server, or any other tracker, such as Linear, Asana or GitHub Issues, through a small script it writes and tests), which board link to open, which Slack workspace and which Desktop folder the project's files go in (`desktopFolder`, read by every skill that saves to the Desktop), then writes the project's entry in ~/.config/claudio/work-status.json. Triggers on "/work-status-setup", "set up work status here", "set up work status for this project", "make work status read <tracker>", "save this project's files in their own Desktop folder".
---

# Work status setup

`/work-status` reads its settings for the project the session is in from `~/.config/claudio/work-status.json`:

```json
{
  "projects": {
    "/Users/you/apps/acme": {
      "jiraInstance": "acme",
      "githubOwners": ["acme-org"],
      "boardUrl": "https://acme.atlassian.net/secure/RapidBoard.jspa?rapidView=12",
      "boardName": "Jira Web Board",
      "slackWorkspace": "acme",
      "people": ["Sam Lee"],
      "desktopFolder": "~/Desktop/acme"
    }
  }
}
```

A project on another tracker has `"tracker": { "name": "Linear", "command": "~/.config/claudio/work-status/acme.sh" }`
in place of `jiraInstance` (Step 3).

This skill writes that entry by asking a few questions, so nobody edits the file by hand. Ask
them one round at a time, each as a numbered question with lettered options and the recommended
one first, so the user can answer "1a".

## Step 1: The folder

Use the session's project folder (its working directory). If that folder holds several repos
(a parent like `~/apps/acme` with `api/` and `web/` inside), keep the parent: the pane matches
any folder below it. Say which folder you'll set up in one line.

## Step 2: Whose PRs

Collect GitHub owners from the remotes of the folder and of each direct subfolder that is a git repo:

```bash
for d in "$FOLDER" "$FOLDER"/*/; do git -C "$d" remote -v 2>/dev/null; done | grep -oE 'github\.com[:/][^/ ]+' | sed 's#.*[:/]##' | sort -u
```

Offer what was found (all of them recommended), each one alone, and "every repo" (leave
`githubOwners` out).

## Step 3: Which tracker

Check the repo's `CLAUDE.md` (and any `CLAUDE.local.md`) for the tracker the project uses, then offer:
each `jira-curl list` instance, Jira through the Atlassian MCP when that connector is signed in, the
tracker the docs name, "another tracker", and "no tracker" (the pane then shows PRs and Slack asks only).

**Jira through jira-curl** needs nothing more: set `jiraInstance`. Recommend it when an instance
exists: it works in headless runs and never needs a sign-in renewed.

**Jira through the Atlassian MCP** is for a user with no `jira-curl` instance. The pane is a mod, and
a mod reaches only the servers `/mcp` lists, so this needs the Atlassian plugin's server
(`plugin:atlassian:atlassian`, from `/plugin install atlassian@claude-plugins-official`); the desktop
app's own Atlassian connector isn't reachable from a mod. Find the site with the server's
`getAccessibleAtlassianResources` tool (`https://acme.atlassian.net`), and run its
`searchJiraIssuesUsingJql` once with `cloudId` set to the site's host and `jql` set to
`assignee = currentUser() ORDER BY updated DESC` to check it answers. Set
`"jiraMcp": { "server": "plugin:atlassian:atlassian", "site": "<site URL>" }`. If the plugin isn't
installed or its server isn't signed in, ask the user to install it or sign in through `/mcp`, and
stop there.

**Any other tracker** gets a tracker command: a script the pane runs once per list, with the list's
name as its last argument, every few minutes. It must:

- print, for `inProgress`, `toDo`, `blocked` and `handedOff`, a JSON array of
  `{ "key", "summary", "status", "assignee", "url", "updated", "blockedBy" }`. `key` and `url` are
  what the row shows and opens (`ACME-12`, the ticket's page), `status` is the tracker's own state
  name (the pane colors blocked, review, QA and in-progress names), `assignee` is a display name or
  null, `updated` an ISO date or epoch milliseconds, and `blockedBy` (optional) the keys blocking it;
- mean by the four lists what the Jira reader means: tickets assigned to the user that are started
  (not blocked), not started (in the tracker's order), and blocked, and open tickets the user
  created or requested that someone else is assigned;
- print `[]` for a list the tracker can't answer, and exit non-zero with a one-line message on
  stderr when it fails (the pane shows that line);
- read its credentials where they already live, a keychain item (`security find-generic-password -s <service> -a <account> -w`)
  or the tool's own CLI login, never written into the script or `work-status.json`. If the tracker has
  no stored credentials yet, ask the user to add the keychain item themselves, and stop there.

Draft it from the tracker's API or CLI as the project's docs describe it, then **show the user the
whole script and get a yes before saving it**: the pane runs it every few minutes, outside Claude's
permission prompts. Save it to `~/.config/claudio/work-status/<project>.sh` (`chmod +x`). [`references/github-issues.sh`](references/github-issues.sh) is a
worked example for GitHub Issues. Then run each of the four lists the way the pane runs it, with the pane's narrow PATH:
`env PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin" /bin/zsh -c '<command> inProgress'`
(a tool outside that PATH needs its absolute path in the script). Show the user what each printed
(count, the first key and status) before writing the settings; fix the script until all four run. Set `"tracker": { "name": "<Tracker>", "command": "~/.config/claudio/work-status/<project>.sh" }`.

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
Linear team, a GitHub project) and a short name for it ("Linear board"), or none.

## Step 5: Slack workspace and people

The pane's person pickers (Review & promote, Handle a Slack message, Assign next to) list the people you've messaged
lately. To keep another project's people out, set the project's Slack workspace: list the hosts in
the drafts' links and offer them.

```bash
grep -rhoE 'https://[a-z0-9.-]+\.slack\.com' ~/Desktop/slack-drafts | sort | uniq -c | sort -rn
```

`slackWorkspace` is the host's first part (`acme` for `acme.enterprise.slack.com`).

`slackSend` is only for a user who asks for it: the channels where the `/slack-drafts` pane shows a
**Send** button in place of Copy for Slack, and the Slack MCP server it posts through, as `/mcp`
lists it. Take each channel's ID from its Slack link.

```json
"slackSend": { "mcp": "slack", "channels": { "C0123ABCD": "#team-agents" } }
```

Then fill the pickers so they're useful from the first day, not only once drafts pile up. Gather the
people this project works with, skipping the user:

- **Slack**: the people in the drafts sent to that workspace (their `tag` names and the recipients
  in the file names), and, with the Slack MCP connected, the people the user has DMed lately.
- **The tracker**: assignees and reporters on the project's tickets updated in the last 30 days.
- **GitHub**: recent PR authors and reviewers in the project's repos
  (`gh pr list -R <owner/repo> --state all --limit 50 --json author,reviews`).

Merge them under the name Slack shows (the pickers pass that name to `/handle-slack` and
`/review-and-promote`, which look the person up in Slack), and offer the list with every name
selected, so the user only drops the ones that don't belong. Save the kept names as `people`.

## Step 6: Desktop folder

Skills that save files for the user (PR reviews, screenshot and evidence folders, standup and
open-work docs, handoffs) put them on the Desktop. Offer to keep this project's together in its
own folder: `~/Desktop/<folder name>` (recommended), or the Desktop itself (leave `desktopFolder`
out). Save the choice as `desktopFolder`, written with `~`.

This is the canonical Desktop-folder rule; every skill that saves to the Desktop carries a marked
copy (repo `CLAUDE.md`, "Shared plumbing"). `<desk>` is the project's Desktop folder: the
`desktopFolder` of its entry in `~/.config/claudio/work-status.json` (the entry whose key is the
working directory or its closest parent), else `~/Desktop`; create it if it's missing. In shell:

```bash
DESK=$(jq -r --arg d "$PWD" '[.projects // {} | to_entries[] | select(.key as $k | $d == $k or ($d | startswith($k + "/")))] | max_by(.key | length) | .value.desktopFolder // empty' ~/.config/claudio/work-status.json 2>/dev/null)
DESK="${DESK:-$HOME/Desktop}"; DESK="${DESK/#\~/$HOME}"; mkdir -p "$DESK"
```

`~/Desktop/slack-drafts/` is not affected: the drafts pane and the phone page read that folder.

## Step 7: Write it

Read `~/.config/claudio/work-status.json` (create it as `{ "projects": {} }` if missing; if it
exists but doesn't parse, show the parse error and stop: never recreate it), set
`projects["<folder>"]` to the answers, leave every other project as it was, and write it back
with two-space indentation. Show the entry you wrote.

Then tell the user to press **Refresh** in the pane (or run `/work-status`) to see it.

## Boundaries

- Writes only the one project's entry in `~/.config/claudio/work-status.json`, and its tracker script in
  `~/.config/claudio/work-status/`.
- Never stores, prints or changes credentials: a jira-curl instance is set up with
  `jira-curl init <name>`, a keychain item by the user. Point them at the step and stop there.
- A tracker script only reads: no request that creates, moves or edits a ticket. It calls only the
  tracker's own API host or its CLI, installs and sources nothing, sends its credentials nowhere
  else, and never runs with `set -x` or `curl -v` (they print the token).
