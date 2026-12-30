# claudio

A Claude Code toolkit — **38 skills, no prefix to type**. Shipping pipelines (new app / ticket / release), code reviews (PR / local / full-repo audit), Claude meta tasks, external integrations, and per-project knowledge vaults.

> **Heads up**: examples throughout use placeholder names — `acme`/`beacon` projects, `acme`/`work` Jira instances, `ACME-####` ticket prefixes. They're illustrative; the plugin works for any project. Two spots hold config you replace with your own: the **Project Map** in `/save-session-to-worklog` and the vault registry under `~/.config/claudio/vaults.json`.

## Installation

```
/plugin marketplace add bernardorubin/claudio-skills
/plugin install claudio@claudio
/reload-plugins
```

Then, in each project you work on, set up its knowledge vault:

```
/vault-init
```

The vault is the plugin's memory: `vault-keeper` reads it for prior context and files what each session learns, `/save-to-vault` and `/wrap-session` write to it, and `/save-session-to-worklog` keeps your worklogs there for `/standup` to read. Without one, those skills lose their memory, and the worklogs land on `~/Desktop/` instead. Until you have a vault anywhere, a new session shows a one-time reminder.

## Skills only — no prefix

Every entry below is a **skill** invocable as `/<name>` (no `claudio:` prefix). Skills appear in the slash palette and **auto-trigger** when you describe the task in plain English. Where a skill below saves to `~/Desktop`, it uses the project's own Desktop folder instead when [`/work-status-setup`](#work-status-setup) set one.

## Shipping pipelines

### `/create-app`
Zero to **first** release. The one-time gauntlet that `/shipit` and `/cut-release` assume is already done: shape the idea into an approved spec (`brainstorming` → `writing-plans`), build it, then survive the seams between services where first releases actually die. It exists for one repeated failure shape — **a dashboard shows a provider "enabled" while its credentials, allowlists, integrations and native app registrations were never copied from dev**, so the app shows no error, just a blank screen or an empty list, and you debug working code for a day. Carries three loaded checklists: `production-auth.md` (the "nothing was copied" audit, plus the client traps where an unauthenticated query returns `[]` and a returning user looks brand new), `foundations.md` (the day-0 calls that later cost a full review cycle — chiefly that **OTA support must be compiled into the binary before the first submission**), and `store-submission.md` (privacy policy, in-app account deletion, App Privacy answers, DSA trader status, and the silent trap of a version keeping an **older** build attached). Holds the same hard line as the other two: builds freely, **never submits, publishes, or ships an OTA** — and "Add for Review" is always your click. Hands off to `/cut-release` the moment v1 is approved. Auto-triggers on "let's build an app", "new app idea", "take this app to the App Store".

### `/shipit`
The full ship pipeline for a ticket (or a described feature/bugfix). Tickets are Jira by default; a repo whose `CLAUDE.md` names another tracker (its CLI or API, states, how to mention someone) gets read, claimed and commented there instead. Hand it a task with no ticket key and it asks first whether to create the ticket or ship without one, instead of guessing. Then: understand → clarify (hard stop — no code until questions are answered; asked in rounds, each with a recommended answer) → implement on a `--no-track` branch → `/simplify` the change, then re-run the gates → open the PR (a change visible on screen gets its before/after screenshots embedded in the body, uploaded with `gh image`) → self-review loop (asks first, then runs `/review-cycle`: living PR comment, fix, push, until clean) → wait for CI checks to go green (fixes failures, re-runs a flake once, never treats pending or "no checks" as green) → address external review → draft a Slack update and wait for you to send it → log to worklog + vault (once, last, so the worklog records who was messaged) → hand back the deploy command. It's a **conductor** — it chains your other skills (`jira-cli`, `pr-description`, `pr-review`, `save-session-to-worklog`, `save-to-vault`, `write-slack-message`) in order and holds two lines: do the work yourself instead of deferring it, and stop before anything that deploys. **Project-agnostic by design** — it reads the repo's `CLAUDE.md` for the base branch, quality gates, PR flow, designated reviewer, dashboards, and deploy command, so it adapts per project instead of hardcoding any. Auto-triggers on "ship ABC-123", "take this ticket end to end", "implement ABC-456 and open a PR".

### `/cut-release`
The per-**release** complement to `/shipit` (which is per-**ticket** and stops at a review-ready PR). When you cut a release, this takes the already-merged code to a submittable build: **pre-flight the release gates first** (is the App Store version train open? build slot free? CI green? version bumped?) — the check that kills the "the version train was already released" upload failure — then bump if needed, build the artifact (you allow `eas build` / local builds / `expo export`), **scan the built artifact for dev credentials and wrong-env markers** — the last cheap moment before a stale bundler cache becomes a credential rotation — generate release notes from the merged tickets, log it, draft the ship update, and **hand back the exact submit command**. Holds the same hard line as `/shipit`: Claude builds to ready, **never runs the submit / OTA / store publish** — you run that. Multi-target and project-agnostic: reads the repo's `CLAUDE.md` for the release target(s), version scheme, build vs submit commands, and gate dashboards. Auto-triggers on "cut a release", "ship a build", "prep the release", "new App Store build". Many `/shipit` runs merge → one `/cut-release` cuts the version.

### `/promote-to-prod`
The ladder from a finished branch to **verified** production: PR into staging → wait for checks → merge → **verify on staging** → PR into main → wait for checks → merge → confirm prod is healthy *and* that the fix is actually live (Chrome MCP / `playwright-cli` / `curl`) → capture evidence. It merges both PRs itself, but only on genuinely green checks and only after staging proved the change didn't break anything — the staging gate is the point, not a formality. Holds four lines: green means green (pending ≠ passed, no-checks-configured ≠ passed), **check the deploy, not the merge** (a merged PR is not a deployed change, so confirm the running commit SHA before verifying behavior), the staging→main PR carries everything else sitting on staging so read that diff and say what's riding along, and if prod comes back broken it **reverts immediately** and tells you first. Evidence lands in `~/Desktop/<TICKET>-prod-evidence/` and it asks afterwards whether to post it to the PR, the Jira ticket, both, or nowhere. Then, **when there is a Jira ticket** (given, or in the PR title, branch or body), it comments what shipped and moves the ticket to **Done** or **Ready for QA** depending on the ticket (QA instructions or ACs left for someone else → Ready for QA; every AC proven on prod → Done; asks you when it isn't obvious), listing transitions first and re-reading the status to confirm. No ticket, no step; a failed or reverted prod never moves one. Never submits to a store, pushes an OTA, or runs a migration — those still stop at `/cut-release`'s boundary. Project-agnostic: reads the repo's `CLAUDE.md` for the real branch ladder, hostnames, merge method, and gates. Auto-triggers on "promote to prod", "push it to prod", "get this to prod", "staging then prod".

### `/review-and-promote`
The loop for a teammate's "ready for review": it finds what they sent (their Slack message, a PR or a ticket), reviews each PR with `/pr-review --comment`, checks it against the ticket's acceptance criteria, and asks one question: promote as is, fix the suggestions ourselves then promote, ask them to fix, or run `/review-cycle` first. It does what you pick through `/promote-to-prod`, then drafts the reply to the teammate in their thread: what's live (or what to fix), and their next tickets, picked and assigned through [`/assign-next`](#assign-next). Given just a name (what the [`/work-status`](#work-status) pane's **Review & promote** picker passes), it looks for the work in Slack first, then the tracker, then GitHub. Never merges without your pick, never sends Slack.

### `/assign-next`
Gives a teammate their next work. Say "assign Sam his next tickets" (or pick Sam in the [`/work-status`](#work-status) pane's **Assign next to** dropdown): it reads what's already theirs in the project's tracker and the board's unassigned tickets that fit them, drops the ones that aren't ready (blocked, waiting on a decision or a design), proposes the next two as a numbered list, assigns the ones you pick (and checks each took), and drafts the Slack message with them linked. `/review-and-promote` runs the same steps for its reply. Never moves a ticket's status, never sends Slack.

### `/handle-slack`
One message, handled end to end. Say "Maya messaged me, check Slack" (or pass a link) and it finds what she sent you, in a DM or group DM, a mention in any channel, or a reply in a thread you're in even when she didn't tag you, then reads it, checks the code, the project's tracker and the vault, and does what it needs: drafts a reply, files a ticket (checked against the tracker first) and replies with its link, builds the change through `/shipit` and replies when it's up, or hands a prod problem to `/investigate`. When it isn't obvious which, it asks once. The [`/work-status`](#work-status) pane's **Handle a Slack message** picker starts it for a person, and its **They replied** button for an ask you sent, which it then clears. Uses the tracker the repo's `CLAUDE.md` names (Jira through `jira-cli` when it names none). Needs the Slack MCP. Drafts only, never sends.

### `/console-assist`
For changes made in a web console (DNS, a domain registrar, a cloud, auth, payments, a store admin) where you only want to sign in and press the last button. It looks up how your team signs in to that console first (the repo's `CLAUDE.md`, then the vault), opens it and waits for you, checks the usage and dependents of anything before staging a delete, revoke or uninstall (live usage means it asks instead), fills everything in up to the final button, then verifies the change from outside the page (reload, `dig`, `curl`) and comments on the ticket. Never types credentials, never presses an irreversible button without your word. Auto-triggers on "open the browser and fill things in for me so I can just confirm".

### `/work-status-setup`
Sets up the [`/work-status`](#work-status) pane for the project you're in, one question at a time (answer "1a"): whose PRs to show (offering the owners in the folder's git remotes), which tracker the tickets come from, which board the Open button opens, and which Slack workspace and people the pickers list. Jira needs only your `jira-curl` instance. Any other tracker (Linear, Asana, GitHub Issues, an in-house one) gets a small script, written from the tracker's API or CLI as the project's docs describe it and run on all four lists before it's saved; it reads its credentials from your keychain or the tool's login and only ever reads. Writes just that project's entry in `~/.config/claudio/work-status.json` and its script in `~/.config/claudio/work-status/`. The pane's **Set up this project** button runs it, the first `/work-status` in a project with no settings starts it on its own, and so does "set up work status here". It also asks where the project's files go: with `desktopFolder` set (say `~/Desktop/acme`), every skill that saves to the Desktop (PR reviews, screenshot and evidence folders, standup and open-work docs, handoffs, flow maps) writes there instead of the Desktop itself. Slack drafts stay in `~/Desktop/slack-drafts/`.

### `/investigate`
Diagnose a production anomaly, bug report, or "why is X happening" — grounded in real evidence, not a guess. Built for the common shape: paste a Slack thread, get back a reply ready to drop into that same thread. Enforces the investigation discipline — **dashboard metrics → raw logs → code**, make zero assumptions, investigate yourself before asking anyone — and it's strictly **read-only** (surfaces a fix for you to decide; hands off to `/shipit` if you want it built). Reads the repo's `CLAUDE.md` "Dashboards & Data Sources" section to know where the truth lives. Auto-triggers on "investigate X", "look into why Y", "figure out what's going on with Z", or pasting an incident/alert/error.

### `/vercel-triage`
Logs in, suggestions out. Reads a Vercel project's runtime logs since the last check (or the last N hours you pass it; 24 on a first run) on production and staging, groups them into distinct issues, skips the noise (scanner probes, crawler chunk loads, one-off QA-branch rows), then searches Jira for each one: an open ticket that already covers it gets a recurrence comment, one that belongs to an open ticket for the same area is folded into it, anything new becomes a proposed bug with the logs link, verbatim evidence, a labelled suspected cause and acceptance criteria. Copies component, epic and priority conventions off the newest bug in the project, and a sprint only when the board runs sprints. Knows the Vercel MCP's traps (the `warning` level filter misses `warn` rows, `group_by: level` only counts a sample, wide queries time out). Labels what it files `vercel-triage`, then re-checks every open labelled ticket and proposes closing the ones whose error has stopped while the route still got traffic. By default it lists all of this as a numbered list and files, comments or closes only what you pick, like the other triage skills; `--file` does it all without asking, and `--dry` reports without moving the window. On a timer: `/loop 1h vercel-triage`. Ships `scripts/md2adf.py` for the ticket bodies. Auto-triggers on "check the Vercel logs for errors and make tickets", "triage the Vercel errors".

### `/figma-triage`
Comments in, suggestions out (formerly `/figma-to-jira`). Say "I got Figma notifications, please check" and it scans every file in the watched Figma projects (`~/.config/claudio/figma.json`) for open threads with a new comment that mentions you or replies in a thread you're in, with no file or frame to name. For each one it reads the whole thread, sorts it into change request, "I updated the design" (the build has to follow), question or nothing to do, groups related comments into one ticket, and checks Jira first: by thread id, Figma file and node, screen name, the request's words and the open tickets in the frame's epic. A request an open ticket already covers gets a comment there, one that belongs to an open ticket for the same screen is folded into it, and only the rest become new tickets (linked to any Done or related ticket). By default it lists those as a numbered list and files only the ones you pick ("file 2"), like `/slack-triage` and `/inbox-triage`; `--file` files them all without asking. It screenshots where each comment is pinned (cropped around the pin on tall frames) and files each ticket with the comment quoted, the screenshot inline and a deep link that opens the comment, labelled `figma-comment`. Questions come back as a list for you to answer in Figma. The default window is since the last run. Read-only on Figma. Needs a Figma personal access token with four read scopes (the skill's Setup lists them and where to click); since personal tokens can't list a project's files, the project's file list is read once from the logged-in Figma web app and saved in `~/.config/claudio/figma.json`. `--dry` reports without moving the window. On a timer: `/loop 2h figma-triage`. Ships `scripts/figma_comments.py` (the scanner, stdlib only) and `scripts/md2adf.py`.

### `/slack-triage`
Mentions in, suggestions out. Checks your Slack @-mentions, DMs and replies in threads you're part of (found from your own thread messages in the last 7 days, since people often answer without tagging you) since the last run, drops what doesn't need you (bots, threads you already answered, messages addressed to someone else, thanks and FYIs), and comes back with a short numbered list: a reply drafted through `/write-slack-message`, a Jira ticket to file (checked against Jira first: covered, fold in, follow-up or new), or work to do (a PR to review, something to investigate). It suggests only: nothing is filed, and nothing is posted to Slack; you answer "file 2, send 1" and it does those items in the same conversation. It runs inside the conversation you're in, so a message about work that conversation touched gets a reply drafted from what it already knows. `/loop 20m slack-triage` repeats it while the session is open, and a run with nothing new prints one line. State (last run, items already reported) lives in `~/.config/claudio/slack-triage-state.json`. `--dry` reports without drafting or saving. Needs the Slack MCP connected.

### `/inbox-triage`
The Gmail twin of `/slack-triage`. Checks the inbox since the last run, filters hard (most of a work inbox is automated: Jira, Figma and Slack notifications that other skills already triage, marketing, receipts, shared and test inboxes, threads you already answered), and suggests a reply saved as a Gmail draft, a Jira ticket (deduped against Jira) for a person's request or a vendor alert about a system you run (a payment provider reporting failures, a console deadline, a deprecation), or work to investigate. A reply that took on work ("on it") still gets the Jira check, so the work gets a ticket. Suggests only: never sends, archives, labels or marks read; you answer "file 1, send 2". Checks the connected account from the thread links and stops if it's the wrong inbox. `/loop 1h inbox-triage` repeats it while the session is open. State lives in `~/.config/claudio/inbox-triage-state.json`. `--dry` reports without drafting or saving. Needs the Gmail connector.

### `/super-triage`
All four triage skills in one check: runs `/slack-triage`, `/inbox-triage`, `/figma-triage` and `/vercel-triage` in turn and gives back one list, most urgent first, numbered across sources and tagged Slack, Email, Figma or Vercel, so "file 2, send 4" still goes to the right skill. A source that's blocked (a connector signed out, a missing token) gets one line saying what fixes it, and the rest still run. Each source keeps its own window and state file. Suggests only. On a timer: `/loop 1h super-triage`.

### Running the triage skills on a loop
`/slack-triage`, `/inbox-triage`, `/figma-triage`, `/vercel-triage` and `/super-triage` are built for `/loop`. Run them inside the conversation you're working in, each on its own timer, and every check lands in that conversation with its context:

```
/loop 20m slack-triage
/loop 1h inbox-triage
/loop 2h figma-triage
/loop 1h vercel-triage
/loop 1h super-triage
```

Type the skill name without its slash: the desktop app won't send a slash command inside `/loop`, and the bare name runs the same skill (the CLI accepts either form).

- **What each check covers**: everything since the previous check. Slack and Gmail add a 10-minute overlap for search lag and drop what was already reported, so on a 20-minute loop a check covers about the last 30 minutes. The first run ever looks back 24 hours (3 days for Figma). After a gap, like a laptop closed overnight, the next run catches up from the last check.
- **Shared state**: the last check is recorded in `~/.config/claudio/` (`slack-triage-state.json`, `inbox-triage-state.json`, `figma-triage-state.json`, `vercel-triage-state.json`), so a manual run in another conversation moves the window for the loop too. Pass a window (`/slack-triage 1d`) to re-check a stretch, including items already reported.
- **Quiet when quiet**: a check with nothing new prints one line. Checks fire between turns, never mid-task, and the loops stop when the session closes.
- **Suggest only**: nothing is posted, sent or filed until you answer ("file 2, send 1").
- **All four at once**: `/loop 1h super-triage` runs the four checks together and gives back one merged list, numbered across sources and tagged Slack, Email, Figma or Vercel. Each source still keeps its own window, so it mixes with a faster loop for one source (`/loop 20m slack-triage`) without repeating anything.

### `/qa`
QA a ticket or PR and **prove** it — exercise every acceptance criterion against the real running system **through the interface that AC lives behind** (API/CLI with the project's own keys, a data query, or the UI — a browser only when the AC is actually about the UI), capture evidence per AC, then **publish** a pass / fail / **could not verify** report with the evidence embedded inline — to the Jira ticket, the GitHub PR, both, or a Slack thread, **asking you where when it isn't obvious** rather than silently picking. Enforces three lines: evidence per AC or it isn't a pass, a **baseline before you conclude** (so a pre-existing failure never gets called a regression), and never claiming more than you proved. Opens the source spec when the ticket cites one, because a ticket's paraphrase of a PRD is not the PRD. Reports only — never merges or deploys. Auto-triggers on "QA this ticket", "verify the ACs", "test this and show me it works", "can we QA it ourselves before shipping".

### `/qa-video`
Record a QA **video** when a screenshot can't prove the thing — a redirect chain, a state machine, an editor interaction, an async path. Default path is `qavid page <url> [--steps steps.mjs]`, which drives the project's own Playwright **headlessly and records the browser page only**: no terminal, no notifications, no Screen Recording permission, and the user's screen stays free while it runs. Whole-screen capture is the fallback for flows that leave one page (`--region x,y,w,h` / `--display N` keep the rest of the desktop out). Also bundles `setup`, which installs ffmpeg via Homebrew and probes the macOS Screen Recording permission — it fails silently, writing a file with zero frames, so the probe counts frames rather than trusting the exit code — plus `preview` (plays it in QuickTime so the user judges the pacing before anything is posted, then `speed 1.5`/`2`/`0.75` re-times it) and `compress`, which walks the crf ladder until the file is under 9MB (headroom under GitHub's 10MB cap), and `gif` for clips under ten seconds. Knows the routing asymmetry that decides where evidence lands: **Jira takes video through its attachments API (so the skill can finish the job), GitHub has no video upload API at all** (so the PR step is handed back with a paste-ready line rather than claimed as done). Refuses to record real patient data, credentials, or a full screen when a window will do. Auto-triggers on "record a video of this", "a screenshot won't show this", "video QA", "attach a video to the ticket".

### `/figma-flow-map`
Compare a built flow with its Figma design, screen by screen. Point it at a Figma page (the reference) and the app's flow definition, and it builds one HTML page: every built step and variant in flow order, each beside the Figma frame it should match, with Figma's swimlanes (the rows under a banner, one per group of users) as lanes. Each Figma frame is marked `1:1`, `state` (the same screen with a dropdown or modal open) or `differs`; a built screen with no frame is "built only" and a frame with no built screen is "not built". The coverage check is the point: every screen frame on the page must be mapped or explicitly ignored with a reason, so "we built every screen" is proven rather than claimed. Optional real-flow screenshots (a headless Playwright walk through `/qa-video`'s recorder) sit beside the Figma thumbnails, and clicking a card compares them at full height. Ships `scripts/flowmap.py` (stdlib only; `frames` lists the page as rows from `get_metadata`, `thumbs` shrinks images with `sips` or `ffmpeg`, `check`, `render`). Auto-triggers on "do our screens match Figma 1 to 1", "compare Figma vs what we built", "draw a diagram of the screens and variants".

## Claude meta

### `/claude-learn`
Reviews the current session and documents valuable learnings into the right CLAUDE.md files (global, project root, or module). Helps future sessions start smarter. Then it reads your own prompts from this project's sessions in the last 14 days, finds multi-step asks you made three or more times, and proposes a skill for each (its name, your words as the trigger, the skills it would chain); it creates only the ones you pick. `/wrap-session` runs it, so learning doesn't depend on remembering to.

```
/claude-learn                # Review whole session
/claude-learn <learning>     # Document a specific learning
```

### `/handoff`
Compacts the current conversation into a self-contained handoff document at `~/Desktop/handoff-<slug>.md` so a fresh `claude` session or another agent can pick up exactly where this one left off. Captures the task, current git/PR state (committed vs pushed vs built vs waiting-to-publish), key decisions and ruled-out approaches, gotchas (confirmed vs suspected), concrete next steps, key files/artifacts by reference, and a suggested-skills list. References other artifacts (PRDs, plans, diffs) instead of restating them, and redacts secrets. Optional argument describes what the next session will focus on. Auto-triggers on "write a handoff doc", "hand this off to a new session", "context is getting long, write a handoff".

### `/session-status`
A status board for the current session, for the long multi-ticket days where work gets started and quietly never finished. Sweeps the whole conversation for every item you asked for — features, bug fixes, tickets, questions you asked, follow-ups Claude promised, things parked for "later" — then verifies each one against real state (`git status`, branch upstreams, `gh pr view`, Jira, whether the gates actually ran) instead of trusting the conversation. Reports each item as Merged / In review / Pushed / Committed / In progress / Blocked / Not started / Dropped, with built-but-unpublished never called shipped, followed by **Blocked on you** (each blocker with the exact ask), **Missing / never confirmed** (claims never verified, ACs never tested, your questions still unanswered), and **Next up** with the skill that does each one. Read-only — it never commits, pushes, fixes, or deploys. Optional freetext filter; `--file` also writes it to the Desktop. Auto-triggers on "where are we", "what's the status of everything", "what's still open", "summarize the work we've done this session", "loose ends".

### `/initiative-status`
Where a named initiative stands across the team, not just this session: "where are we on the self-pay transition", "check the #launch channel, do we need to promote, what's next, what's missing". Finds the Slack channel, the epic and its tickets, reads the channel's asks and claims (asks to you first, since an unanswered one is usually the blocker), then checks each claim against real state: ticket status, whether each PR's merge reached the production branch, gates in code that keep a merged feature hidden on production, and the record a blocker names (a product variant, an env var). Leads with the verdict (anything to promote? what is it waiting on?), then where it stands, what's missing before launch and what's next, and drafts the channel update through `/write-slack-message`. Read-only; offers `/promote-to-prod` when merged work is waiting, never sends Slack.

### `/update-claudio`
Updates this toolkit to its latest published version without you remembering the `/plugin` incantations. Runs the non-interactive `claude plugin` CLI — `marketplace update claudio` then `update claudio@claudio` (the verb that actually upgrades; `install` no-ops when already installed) — reports the old → new version, and reminds you to run `/reload-plugins` (or restart) to apply it in the current session (it's automatic next session; a skill can't run `/reload-plugins` itself since that's interactive UI). Falls back to handing you the manual slash commands if the CLI isn't available. You don't have to remember to run it: once a day (at session start, then hourly in a session left open) the plugin checks the published version, and when yours is behind it toasts once and the Pet says so on your turn (the status line does, with the Pet off). Turning on auto-update for the `claudio` marketplace in `/plugin` (Marketplaces tab) makes all of this unnecessary. Just pulls the newest published build — for changing what a skill *does*, that's an edit to its SKILL.md. Auto-triggers on "update claudio", "update my skills to the latest", "update the toolkit".

## Integrations

### `/prd-to-jira`
Breaks down a PRD, spec, or feature document into a Jira epic with well-structured, right-sized tickets organized by work area. Auto-triggers when you share a PRD or ask to "create tickets", "break this down", "make Jira tasks".

```
/prd-to-jira                          # Expects PRD pasted in conversation
/prd-to-jira <path-or-url-or-key>     # Path, URL, or Jira ticket key
```

### `/save-session-to-worklog`
Logs the current session's work into a monthly worklog file. **Vault-aware**: if the current project is registered in `~/.config/claudio/vaults.json` (via `/vault-init` or the `vault-keeper` skill), the worklog lands in `{vault}/raw/work-logs/<user-slug>/`. Otherwise falls back to `~/Desktop/`. Each day ends with an `Open:` block of threads still open, which `/standup` reads for Today and Blockers; a thread is carried into the next day's block, marked with the date it opened, until it is checked and closed, so loose ends don't get lost when a session ends. For standups and invoicing — not git history. Auto-detects the project; multiple repos belonging to the same project share one file.

```
/save-session-to-worklog                       # Auto-detect project
/save-session-to-worklog --project acme        # Force project name
```

### `/standup`
The read-back companion to `/save-session-to-worklog`: it writes standup notes **from the worklog** (the ground truth the worklog skill wrote) to `~/Desktop/standup-YYYY-MM-DD.pdf`, so the update reflects what actually got done rather than what you half-remember. Daily mode reads the last working day's entries (vault-aware, same source), confirms ticket status in the project's tracker, pulls "today" from your in-progress tickets or a quick ask, and keeps it to 3-6 one-line bullets (Yesterday / Today / Blockers), printed with macOS's built-in `cupsfilter`. Give it a range (`week` for since the most recent Monday, `5d` for the last five days, "since last Tuesday", `--since <date>`) and it reads every logged day in it and writes a one- or two-page PDF for a standup or weekly meeting: a summary of how many tickets shipped in which repos, then **Shipped**, by release from each project repo's `CHANGELOG.md` (or GitHub releases), then other work grouped by initiative, **Waiting on others** and **Next up** from the project's tracker. The tracker is the one `/work-status` is set up with (Jira through `jira-cli`, or the project's tracker command), so it works on any tracker. Range mode prints HTML through headless Chrome when it's installed, else `cupsfilter`. `--md` (or asking for markdown) writes `~/Desktop/standup-YYYY-MM-DD.md` instead, and a later "update my standup" edits that file. If the worklog has nothing logged for the last working day, it says so instead of inventing a standup. Auto-triggers on "write my standup", "standup update", "what did I do yesterday for standup", "what shipped this week", "summary for the weekly meeting".

### `/plate`
Everything open in the project you're in, as one doc at `~/Desktop/<project>-open-work-YYYY-MM-DD.md`, highest first and every item linked. A list from the tracker alone misses a teammate's queue and the asks that came in on Slack and never became a ticket, so it reads four sources: your open tickets in every project (not just the main board) and each teammate's, read live from the tracker `/work-status` is set up with; the newest `Open:` block in your worklog, each thread checked before it's listed; the last 7 days of Slack requests to you, sorted into answered, waiting on them, or unanswered with no ticket; and open PRs. Sections: Ready to work, On staging or in review, each teammate's plate (with what's queued after it), Requests not solved yet, Waiting on someone else, backlog lines, Closed since the last list, Other boards. Read-only: it files, sends and assigns nothing. Name teammates ("Sam and Lee"), or it takes the project's `people` who hold open tickets. Auto-triggers on "what's on our plate", "what's next / left over?", "prepare me a doc of all our tickets".

## Knowledge vaults

### `/vault-init`
Scaffold a Karpathy-style LLM Wiki vault for the current project. Interactive: asks for vault path, project path, git, and (optionally) a private GitHub repo. Writes a generic `CLAUDE.md` schema, sets up `raw/`/`wiki/`/`templates/`, and registers the project → vault mapping in `~/.config/claudio/vaults.json` so the `vault-keeper` skill auto-engages.

```
/vault-init                            # Interactive
/vault-init ~/MyProjectVault           # Specify vault path; still asks the rest
```

After init, drop sources into `{vault}/raw/`, ask Claude to ingest, and browse the result in [Obsidian](https://obsidian.md). The vault auto-updates during sessions in the registered project.

### `/vault-resolve-conflicts`
Auto-resolve merge/stash conflicts in vault markdown by keeping BOTH the incoming and local changes for every conflict block (union merge). Designed for `wiki/log.md`, `wiki/index.md`, and other append-only/list-style vault files where union-merging is almost always the right call. Vault-only — refuses to run outside a registered vault. After resolving, surfaces near-duplicate adjacent lines (the "same fact, two phrasings" pattern) for the user to pick one.

```
/vault-resolve-conflicts
```

### `/vault-cleanup`
A maintenance pass over the vault's `wiki/`, run by hand when you want it (nothing schedules it). Where `vault-keeper`'s lint mode only reports, this fixes what is safe and asks before anything destructive: it runs the mechanical fixes (invalid YAML, links to missing pages, index entries rewritten from each page's `summary:`, dead and duplicate entries dropped), strips status that crept back into pages, reviews the pages changed since the last cleanup for stale claims (verifying against the code or tracker before changing one), then lists closed-ticket pages with nothing durable, pages about retired systems and near-duplicates as prune, archive or merge candidates and waits for your yes. Ends with one `lint` line in `wiki/log.md`, a commit and a push. A vault's own cleanup section in its `CLAUDE.md` wins over the defaults, as does its own `scripts/vault_maintain.py` over the bundled one. Never touches `raw/`.

```
/vault-cleanup            # fix, then ask about candidates
/vault-cleanup --dry      # report only, change nothing
```

### `/vault-keeper`
Reads from and writes to a registered project's knowledge vault (Karpathy-style LLM Wiki). Auto-fires when documenting findings (architecture decisions, integration quirks, debugging discoveries, team facts), looking up domain context, ingesting raw sources, or asking for a vault lint. Resolves the current cwd against `~/.config/claudio/vaults.json`; if no vault is registered for the project, the skill self-terminates silently. Each vault carries its own `CLAUDE.md` (the schema authority) — the skill defers to it for project-specific rules.

**Four modes triggered by user intent:**

- **Read** — domain questions ("what does X do?", "who owns Y?"). Reads `wiki/index.md`, follows links, synthesizes with citations to specific wiki pages.
- **Write** — proactive auto-update. When you encounter an integration quirk, architectural decision, debugging finding, or team fact worth preserving, the skill files it into the relevant `wiki/` subfolder and updates `index.md` (status stays in your tracker; decisions go to `wiki/decisions.md`). No permission needed for small touches.
- **Ingest** — adding a new raw source. Discusses takeaways with the user before writing, then creates a summary page + updates concept/entity pages, all cross-linked.
- **Lint** — surfaces orphans, contradictions, stub pages, stale claims, format violations, and index drift. Reports without auto-fixing.

To set up a new vault, use `/vault-init`.

### `/save-to-vault`
A deliberate end-of-session sweep that files everything valuable from the **whole conversation** into the vault in one pass. Where `vault-keeper` writes facts incidentally as they surface during work, this is the explicit "we're done, capture what we learned" command — the session-level analogue of `vault-keeper`'s ingest mode, with the conversation itself as the source. It defers to `vault-keeper`'s write-mode rules and the vault's own `CLAUDE.md` for page format, citations, and the index/log update; its added value is scope (review the entire session) and dedup (skip anything `vault-keeper` already filed this session). If no vault is registered for the project, it offers to run `/vault-init` on the spot rather than self-terminating silently.

```
/save-to-vault                                 # Sweep the whole session into the wiki
/save-to-vault save whatever's valuable        # Same, natural-language form
```

Complementary to `/save-session-to-worklog`: the worklog records *what you did* (standups/invoicing, `raw/work-logs/`); `save-to-vault` records *what you learned* (cross-linked domain knowledge, `wiki/`). Running both at session end is a reasonable habit.

### `/wrap-session`
The "do both" end-of-session command, for when you'd otherwise type `/save-session-to-worklog` and `/save-to-vault` back to back. It's a thin conductor: it invokes `save-session-to-worklog` first (forwarding any args — freetext notes, `--project`, `--dry`), then `save-to-vault`, then `claude-learn` (CLAUDE.md learnings and skill candidates), then cleans up the project's files and the session's local git branches, then gives one combined report. With a project folder set (`desktopFolder`, from `/work-status-setup`), the cleanup goes through that whole folder, earlier sessions' files included: screenshots, evidence, reviews and handoffs named after a ticket or PR go to the Trash (never `rm`) once that ticket is done or that PR is merged, checked live. It asks which of the rest can go, and moves what you keep into the folder's `keep/`, which it then skips. On `~/Desktop` itself it only touches what this session wrote. It keeps a handoff written for the next session, worklogs, `weekly-summaries/` and `slack-drafts/`. Then it deletes the local branches this session created once their PR is merged (squash merges included) and nothing local is left unmerged; branches from other sessions, open PRs and remote branches are left alone, and the report gives each deleted branch's SHA so you can bring it back. It reimplements neither; each sub-skill's rules (project detection, vault routing, dedup, git-sync) apply unchanged. `--dry` previews the worklog, skips the vault write, lists the CLAUDE.md updates and skill candidates without writing them, and lists what the cleanup would trash and which branches it would delete, without doing either.

```
/wrap-session                                  # Worklog, vault sweep and learnings in one pass
/wrap-session also paired with Ana on the API  # Forwards the note to the worklog step
/wrap-session --dry                            # Preview the worklog, write nothing
```

## PR helpers

### `/pr-description`
Generates a GitHub-ready PR description from the diff and updates the PR directly via `gh`. Falls back to saving to `~/Desktop/pr-description.md` if the GitHub update fails. Auto-triggers on phrases like "write a PR description", "draft the PR body", "update the PR".

```
/pr-description              # Auto-detect PR from current branch
/pr-description 463          # Specific PR by number
/pr-description <pr-url>     # Specific PR by URL
```

### `/write-slack-message`
Drafts a Slack message ready to paste, business-casual, with **no sentence cap** — an incident summary is longer than a question, and padding the question is the same mistake as truncating the summary. Two registers: **tiny by default** (the ask or the answer, nothing else — no context, no rationale, no recommendation) and **full on request** ("full", "longer", "detailed", or an inherently multi-item update), which buys more items, not more words per item. Keeps the cut-on-sight list (reasoning, recaps, hedges, detail that belongs in the linked doc), the mandatory cut pass, and the line telling you what it cut so you can add anything back.

**Where it saves.** `~/Desktop/slack-message-for-<recipient>.md` by default, overwriting the previous draft for that person. Create `~/Desktop/slack-drafts/` and it switches to timestamped files in there instead, so rewriting a message stops destroying the version it replaces. The folder's existence is the opt-in and the skill never creates it for you. A redraft to the same person moves the draft it supersedes to the Trash, so the pane only shows the current one.

**Reading drafts back.** `/slack-drafts` opens a pane of every draft with **Copy for Slack** (an HTML clipboard copy, so `[label](url)` pastes as a real link) and delete; the optional [`slack-drafts-mobile`](../slack-drafts-mobile/README.md) plugin brings the same copy to your iPhone. See [Mods](#mods).

**With the Slack MCP connected**, the report line names where to post it (the thread, channel or DM, linked so one click opens it in Slack) and who to tag (each looked up in Slack, linked to their profile), instead of a vague `everyone`. In the drafts folder the same two lines sit at the top of the draft, so the pane and the phone page show them above the message; neither copy includes them. It only reads through the MCP and never posts: anything posted that way carries a "Sent using Claude" footer.

**On a phone**, say so and the reply links the `slack-drafts-mobile` phone page instead of the file path. The draft never goes in the chat, on any device.

Auto-triggers on phrases like "draft a slack message", "how should I phrase this for slack", "write up a slack post".

## Jira

### `/jira-cli`
Read/update/comment/transition Jira tickets directly from the shell via the bundled `jira-curl` CLI. Supports multiple Jira instances per machine (e.g. work + personal). Auto-triggers when you paste a Jira URL or key (`ACME-1234`, `WEB-456`) or say things like "update the description on ABC-123", "add a comment to …", "what's the status of …", "move this to In Progress".

**First-time setup:** the skill self-installs on first use — Claude detects the missing binary, runs the bundled installer, and prompts you for credentials. If you'd rather set it up manually:

```
bash "$(ls -dt ~/.claude/plugins/cache/*/claudio/*/skills/jira-cli/scripts/jira-curl 2>/dev/null | head -1)" install
jira-curl init <name>      # interactive: base URL + email + API token
jira-curl list             # show configured instances
```

Credentials are stored at `~/.config/jira/credentials` with mode 600. Add as many instances as you need by re-running `jira-curl init <name>`. If `~/.local/bin` isn't on your `$PATH`, the installer prints the export line to add to your shell rc.

## Code review

### `/pr-review` — Confidence-scored code reviews (3 modes)

Runs multiple focused review agents in parallel, each examining the code from a different angle (security, correctness, code quality, performance). Findings are scored on a 0-100 confidence scale, and only issues scoring 80+ are surfaced — cutting noise while catching real problems. Results are saved to a markdown file you can share, reference later, or track progress against as you fix issues.

**Stack-aware:** the changed files decide which reviewers run. Security, correctness and quality run on every PR. A frontend diff adds the performance/UX/accessibility reviewer; a backend diff adds the runtime/data/contracts reviewer (blocking I/O in async handlers, transactions and races, idempotency, migrations, paid external calls, route-level tests); a full-stack diff gets both. When a backend change removes or renames a route, field, or event, the reviewers grep the sibling repos for callers and check whether those callers are live in production before rating it.

#### The three modes

| Mode | When | Input | Output filename |
|------|------|-------|-----------------|
| **PR** (default) | A PR number is given or auto-detected from the current branch | The PR's diff | `pr-review-{number}.md` |
| **Local** | No PR exists, OR `--local` flag, OR you ask to "review my uncommitted work" / "review my branch" | `git diff origin/main...HEAD` + uncommitted | `pr-review-{branch}.md` |
| **Full repo** | `--full-repo` flag, OR you ask for a "full repo audit" / "audit the whole codebase" | Every source file (with sensible exclusions) — confirms before running on >50 files | `code-audit-{repo}.md` |

#### Usage

Auto-triggers on natural language. Examples:

```
review PR #463                           → PR mode
run a pr review                          → Auto-detect PR; falls back to local if none
review PR 463 in lite mode               → Lightweight: fewer agents, diff-only
review my uncommitted changes            → Local mode
audit my branch                          → Local mode
audit the whole repo                     → Full repo mode (asks to confirm if >50 files)
do a full repo audit in lite mode        → Full repo + lite
```

Or invoke explicitly via slash with flags:

```
/pr-review --local
/pr-review --full-repo
/pr-review --full-repo --lite
/pr-review 463 --comment
```

**GitHub-comment ready.** The review file renders cleanly as a PR comment: a one-line title with the risk, a short verdict, a counts table, then numbered findings with plain-English titles, linked locations, and the suggested fix collapsed as a diff. Minor findings, fixed items, and history collapse in `<details>`. Pass `--comment` (PR mode) to post it directly — the skill maintains one living review comment per PR, updated in place on every re-run.

#### Modes

| | Full (default) | Lite |
|---|---|---|
| **Core agents** | Security, correctness, quality, plus frontend and/or backend reviewer by stack | 2 combined (security+correctness, quality+stack lens) |
| **Specialist agents** | Up to 3 additional (silent failures, comments, types) when triggered | Same triggers apply |
| **File reading** | Every changed file read in full | Diff only, selective file reads |
| **Code snippets** | Before/after fix suggestions included | Descriptions only |
| **Subagent model** | Your active model | Sonnet |
| **Direct review threshold** | ≤3 files / ≤150 lines | ≤8 files / ≤500 lines |
| **Best for** | Final reviews, security-sensitive changes, large PRs | Day-to-day PRs, quick checks, iterating on fixes |

**Tip:** Run a full review first, then use lite for re-checks as you iterate. Both write to the same file.

#### The Review Loop

The skill is designed for iterative use, not just one-shot reviews.

```
1. Run pr-review            → Initial review, issues identified
2. Fix the flagged issues    → Make code changes
3. Run pr-review again       → Resolved issues marked ✅ Fixed (strikethrough),
                               new issues from your fixes surfaced
4. Repeat                    → Until the review is clean
```

When the skill detects a prior review file (same PR, same day):
- **Resolved issues** get ~~strikethrough~~ with a ✅ Fixed badge — they stay visible for history but are excluded from issue counts
- **Still-open issues** remain unchanged
- **New issues** are appended to the appropriate severity section
- **Issue counts and risk level** are recalculated based on open issues only
- **A revision entry** is added to the log at the bottom of the file

#### Review Agents

**Core agents (full mode; Agent 4F/4B chosen by the diff's stack)**

- **Agent 1 — Security** (*think like an attacker*): input validation, injection (SQL/XSS/command), authn/authz bypass, sensitive data exposure, CSRF/CORS/headers, insecure deserialization, breaking changes (consumers of modified types/exports/APIs)
- **Agent 2 — Correctness** (*think like a QA engineer*): race conditions, null/undefined handling, logic errors, memory leaks, state management bugs (stale closures, missing hook deps), error propagation, edge cases
- **Agent 3 — Code Quality** (*think like a senior reviewer*): typing for the languages in the diff (TypeScript strictness, Python type hints/pydantic), SOLID, DRY, naming, project pattern adherence (reads CLAUDE.md), test coverage, missing companion changes (typegen, env vars, etc.)
- **Agent 4F — Frontend Performance & UX** (*frontend/fullstack diffs; think like a user on a slow connection*): re-renders/memoization, query/fetching efficiency, bundle size (client vs server), accessibility, loading/error states, cleanup, dependency audit when `package.json` changed
- **Agent 4B — Backend Runtime, Data & Contracts** (*backend/fullstack diffs; think like the on-call engineer*): blocking I/O in async handlers, transactions and read-then-write races, idempotency, API/event contract changes (sibling repos grepped for callers), migrations, paid/rate-limited external calls, error-to-status mapping, route-level tests, dependency audit when `pyproject.toml`/`requirements*.txt`/`go.mod`/`Gemfile` changed

**Specialist agents (triggered automatically when relevant)**

- **Silent Failure Hunter** — fires when diff has try/catch, `.catch()`, `|| fallback`, etc. Looks for swallowed errors, masking fallbacks, missing logging, retries without backoff.
- **Comment Accuracy** — fires when diff adds/modifies 5+ comment lines. Catches comments that contradict code, stale references, undocumented TODOs, JSDoc mismatches.
- **Type Design** — fires when diff introduces new types/interfaces. Flags types allowing invalid states, missing `readonly`, overly broad types (`any`), missed discriminated unions.

**Lite mode** consolidates the core agents into 2 (Security+Correctness, Quality+the frontend and/or backend lens) and reads diff only. Specialist agents still trigger when relevant.

#### Confidence Scoring

Every finding is scored 0-100:
- **0-49**: likely false positive or pre-existing → filtered out
- **50-79**: might be an issue but below threshold → filtered out
- **80-100**: high confidence → included in review

If 2+ agents independently flag the same issue, severity gets boosted one tier (suggestion → improvement → critical). Cross-agent agreement is a strong signal.

#### Output Format

Reviews saved as `pr-review-{PR_NUMBER}.md` (one stable file per PR — re-runs update it incrementally; dates live in the header and revision log) containing:
- Risk assessment (🟢 LOW / 🟡 MEDIUM / 🔴 HIGH / ⛔ CRITICAL)
- Issues grouped by severity with location, confidence score, impact
- Before/after code snippets (full mode only)
- Breaking changes and dependency notes
- Good practices observed
- Issues indexed by file
- Revision history

#### How It Compares

`pr-review` vs Anthropic's built-in `review-pr` toolkit:

![Comparison](comparison.png)

### `/review-cycle`
The review-**and-fix** loop, where `/pr-review` only reviews. It's a thin conductor over `/pr-review`: it reviews the PR and posts the findings as **one living PR comment**, then fixes the findings it judges worth fixing (critical + solid improvements — it leaves nitpicks/false-positives/out-of-scope with a noted reason, not a blind fix-everything), runs the repo's quality gates, pushes, and **edits that same comment in place** on each pass (strikes through what's fixed, surfaces anything new) — looping until clean. **Other AI reviewers are folded in when the PR has them**: it finds any review bot by account type rather than by name (GitHub Copilot, CodeRabbit, and whatever a repo runs), drops deploy and coverage bots, checks each bot claim against the current code, triages the real ones with its own findings, then replies on each bot thread and resolves the settled ones. A repo with no review bots just skips that step. The end state is one PR comment that tracked the review to resolution, plus a short summary of what was fixed vs deliberately left. Reach for it when you want the issues *fixed and pushed*, not just listed. `/shipit` invokes it as its self-review step (after asking whether the PR even needs a cycle). Auto-triggers on "run the review cycle", "review and fix this PR", "do the review loop". Never deploys/publishes — a review cycle fixes and pushes, nothing more.

## Mods

The plugin also carries one function-hooks module ([`hooks/register.tsx`](hooks/register.tsx)) with three mods: the usage band, `/work-status` and `/slack-drafts`. Built on Claude Code's function-hooks plugin API (early access, may change between releases).

### Usage band

A band above the prompt (terminal and desktop Code tab) with two bars:

```
Context       ━━━━──────────────  14%  used · 137.8K of 1.0M
5-hour limit  ━━━───────────────  18%  used · resets in 4h 51m
```

- **Context**: context window used. Green, then yellow from 40%, orange from 60%, red from 85%.
- **5-hour limit**: how much of the 5-hour rate-limit window you've used, filling from empty as you go. Green, then yellow from 50% used, orange from 75%, red from 90%. Shows "no reading yet" until the first reply (and off a subscription).

Desktop draws SVG bars; the terminal draws `■□` bars. Updates after every turn, and the reset countdown ticks every minute. Collapse it with `[-]` or ctrl+x ctrl+a.

Off by default, since another plugin's band (a skin, say) may want that spot: turn on the **Usage bars** option in `/config`, or set `pluginConfigs["claudio@claudio"].options.usageBars` to `true` in `~/.claude/settings.json`.

#### Pet

Claude's pixel mascot on the band's right edge, showing at a glance what Claude is doing and whether it needs you. The desktop draws [Mascot Studio](https://github.com/harriszed/mascot-studio)'s animated poses (credits in [hooks/mascot/NOTICE.md](hooks/mascot/NOTICE.md)); the terminal keeps a text sprite.

- **Working**: acts out the running tool.
  - Read: reading
  - Grep and Glob: searching code
  - Edit and Write: writing
  - web searches, fetches and browser tools: searching the web
  - subagents: directing helpers
  - plans and todos: ticking off a list
  - skills: a wizard hat
  - Bash: running commands, or committing for `git commit`/`git push` and testing for test runs
  - every other tool: using a tool

  Between tools it thinks, and a tool that fails shows an error for 3 seconds.
- **Skills**: while a claudio skill runs, the gap between its tools shows its pose instead of thinking. `/promote-to-prod` and `/cut-release` launch a rocket, `/investigate` thinks it through, and the other claudio skills with a scene wear the wizard hat. It catches the skill however it starts, keeps it through helper skills, and drops it when the turn ends.
- **Your turn**: a celebration for 5 seconds after each answered turn and a greeting when the session starts, then idle. In that order it shows typing while you write a message, "context nearly full" past 60% context, a coffee break past 75% of the 5-hour window, or sleep from an hour after the last turn ended (or after the session started).
- **Needs you**: waiting for you while a permission dialog, a question (AskUserQuestion) or a plan to approve (ExitPlanMode) waits.
- **Compacting**: tidying up while the conversation is compacted.
- **Update me**: on your turn while a newer claudio is published, `claudio X is out: run /update-claudio, or turn on auto-update in /plugin` shows under "Your turn".

On your turn past 60% context it also says `Context N% full: try /compact or /clear`, when the band has room; on a narrow band it keeps "Your turn" so the pet stays. The terminal's text sprite (`( •_•)📖`, `(=‿=)z`) grows with the context, tires near the 5-hour limit and frowns under 💢 when an update is out.

Desktop draws an animated SVG (still under reduced motion); the terminal draws its one-row text sprite stepping every half second. It shows with or without the usage bars, and gives way when the band is too narrow for both. An approved command keeps "Needs you" until it finishes, since no event marks the moment a dialog is approved. Off by default: turn on the **Pet** option in `/config`, or set `pluginConfigs["claudio@claudio"].options.pet` to `true`. While it's off, one toast per install points at it, since an update skips the install screen that lists new options.

### `/work-status`

A pane beside the chat with the status of your work: your tickets, your PRs and the Slack asks you're waiting on, read live from your tracker and GitHub, so there's nothing to keep in sync. Run `/work-status` to open it.

**What you need:** `gh` signed in (`gh auth login`) for PRs. For tickets: Jira through a `jira-curl` instance (see [`/jira-cli`](#jira-cli)) or the Atlassian plugin's MCP server (`/plugin install atlassian@claude-plugins-official`, signed in through `/mcp`), or any other tracker you can reach from the shell (an API with a key in your keychain, or a CLI you're logged into); `/work-status-setup` connects it. For Slack asks, drafts saved by [`/write-slack-message`](#write-slack-message) into `~/Desktop/slack-drafts/` and marked Sent in the [`/slack-drafts`](#slack-drafts) pane. The buttons run other claudio skills, so they work as those skills do (the Slack ones need the Slack MCP).

**The header** shows when it last refreshed, **Open <board name>** (your tracker's board, for example "Open Jira Web Board") and **Refresh**, which refetches the tracker and GitHub and rescans your sent drafts right away; otherwise that happens every five minutes, and the drafts every minute.

**Buttons** run their command with one click, as if you'd typed it in the session the pane is in (a running turn finishes first):

- **🚀 Ship it**, **Wrap session**, **Handoff**, **Standup**, **Session status** and **Week summary** (`/standup week`), one row.
- **🔍 Review & promote**, **💬 Handle a Slack message** and **📌 Assign next to**: pick a person and the pane runs `/review-and-promote <name>`, `/handle-slack <name>` or `/assign-next <name>`. They list the people your sent drafts went to in the project's Slack workspace, whoever holds a ticket you handed off, whoever you're waiting on, and the project's `people`, newest first, plus **Someone else…**, which puts the command in the prompt for you to type the name.
- **🧭 Triage**: Everything (`/super-triage`), Slack, Inbox, Figma or Vercel.

**Current work** comes in four tabs, each with its count. One list shows at a time, with a line saying what it holds, and the pane reopens on the tab you left:

- **In progress**: your tickets in progress (not blocked), each with its open PRs, plus draft PRs with no such ticket.
- **Blocked**: what you're waiting on, by person: a reply to a Slack ask you sent, a review or merge of your ready PR, or the ticket blocking yours. Each person gets one line saying what they hold ("1 Slack reply"), folds on its own (folds carry into the next session) and shows five rows before **Show all**.
- **Handed off**: open tickets you reported that someone else is assigned, by person ("4 tickets to finish").
- **To do**: your not-started tickets in the tracker's order (up to 15).

In every row the key (`ACME-1234`, `web#668`, a Slack thread) is the link that opens it, and the status shows in its color (blocked red, in review purple, Ready for QA amber, in progress blue, done green) beside its age; @names in Slack asks show in purple. A click on the title opens the row to its whole text and its own buttons: **🚀 Ship it** (`/shipit ACME-1234`) and **🧪 QA** on a Ready for QA ticket, **🔁 Review cycle** on your PRs, and on a Slack ask **💬 They replied**, which runs `/handle-slack` for that thread (it reads the reply, does what it needs and clears the ask), or **✕ Dismiss**. `/slack-triage` also clears the asks that got a reply. A Slack ask with no reply after 30 days drops off, and Handed off shows tickets touched in the last 30 days.

**Slack asks** come from your drafts: a draft that tags someone or asks a question becomes a row when you press Sent on it, built from its `tag` and `post_in` lines and linked to the thread (or the person's profile). They're kept per Slack workspace, in `~/.config/claudio/work-status/slack/<workspace>.json`, so a project only ever reads its own workspace's asks: Happy's never show in Meyer's pane. An ask with no Slack link goes to `unsorted.json`, which shows only in a project with no workspace set, and a folder with no settings and no GitHub remote shows no PRs until it's set up. (The single `waiting-on.json` from 6.2 is sorted into these files once, then renamed `waiting-on.json.moved`.)

**Each project gets its own settings**, picked by the session's folder (the longest match wins, so a parent folder covers the repos inside it). The first time you open `/work-status` in a project with no settings, it starts [`/work-status-setup`](#work-status-setup) on its own (once per project); until it's set up, the pane shows your PRs (from the owners in the folder's git remotes) and your Slack asks, with a **Set up this project** button that runs the setup again. The settings live in `~/.config/claudio/work-status.json`, which you can also edit by hand:

```json
{
  "projects": {
    "/Users/you/apps/acme": {
      "jiraInstance": "acme",
      "githubOwners": ["acme-org"],
      "boardUrl": "https://acme.atlassian.net/secure/RapidBoard.jspa?rapidView=1",
      "boardName": "Jira Web Board",
      "slackWorkspace": "acme"
    },
    "/Users/you/apps/client": {
      "tracker": { "name": "Linear", "command": "~/.config/claudio/work-status/client.sh" },
      "githubOwners": ["client-org"]
    }
  }
}
```

- `jiraInstance`: your `jira-curl` instance, for a project on Jira.
- `jiraMcp`: Jira through the Atlassian MCP instead, for someone without `jira-curl`: `{ "server": "plugin:atlassian:atlassian", "site": "https://acme.atlassian.net" }`, the Atlassian plugin's server and the Jira site. A mod reaches only servers `/mcp` lists, so the desktop app's own Atlassian connector doesn't work here. `jiraInstance` wins when both are set.
- `tracker`: for any other tracker, a name and a command the pane runs once per list with the list's name last (`inProgress`, `toDo`, `blocked`, `handedOff`); it prints a JSON array of `{ key, summary, status, assignee, url, updated, blockedBy }`. `/work-status-setup` writes and tests it, keeps credentials in your keychain or the tool's own login (never in the file), and ships a [GitHub Issues example](skills/work-status-setup/references/github-issues.sh). Leave both out for PRs and Slack asks only.
- `githubOwners`: the owners whose PRs to show (all of yours when left out).
- `boardUrl` and `boardName`: the board the Open button opens and names.
- `slackSend`: the channels the [`/slack-drafts`](#slack-drafts) pane may post to when you press Send, and the Slack MCP server it posts through, as `/mcp` lists it: `{ "mcp": "slack", "channels": { "C0123ABCD": "#team-agents" } }`. The ID is in the channel's Slack link. Leave it out and every draft keeps Copy for Slack.
- `slackWorkspace`: the first part of the Slack host (`acme` for `acme.slack.com`), so the pickers and the Blocked tab only show that workspace's people and Slack asks; `people`: names they always list, which `/work-status-setup` gathers from your Slack drafts and DMs, the tracker's recent assignees and the repos' recent PR authors.

A source that fails shows its error, in red, in every tab it feeds, and the rest still draws; a `work-status.json` that doesn't parse shows its parse error instead of the setup card. The tracker and GitHub refresh every five minutes only while the pane is open. On by default; turn off the **Work status** option in `/config` to remove it.

### `/slack-drafts`

A pane for the drafts `/write-slack-message` saves to `~/Desktop/slack-drafts/`. For the same drafts on your iPhone, with Slack formatting intact, install the optional [`slack-drafts-mobile`](../slack-drafts-mobile/README.md) plugin: it syncs this folder to a small page on your own Vercel account.

- The pane shows the drafts for the open project's Slack workspace (the `slackWorkspace` its `/work-status` settings name), read from each draft's `post_in` or `tag` link, plus drafts that name no workspace. A button shows the other workspaces' drafts, under a heading each. A project that names no workspace sees every draft, grouped by workspace once there is more than one. The files stay in the one folder.
- `/slack-drafts` opens the pane: one card per draft, newest first, rendered as Markdown with each `@name` in purple (a typed @ pastes as plain text, so those are the ones to re-tag in Slack), with where to post it and who to tag (linked) above the message when the skill found them.
- A draft whose header lists `attach:` files (screenshots, recordings) shows a 📎 button per file that selects it in Finder, ready to drag into the Slack message.
- Saving a draft opens the pane on its own, and a save or delete in any session shows in every open pane within a few seconds.
- **Copy for Slack** puts an HTML version on the Mac clipboard (via `osascript`), so `[label](url)` pastes as a link and backticks as code.
- **Send to #channel** takes its place on a draft for a channel you listed in the project's `slackSend` setting (below, off until you add it): pressing it posts the message as shown through your Slack MCP server, tags the people on the `tag` line, replies in the thread when `post_in` links a message, and moves the draft to `sent/`. Slack marks these posts "Sent using Claude". Only your press posts: Claude can't press it, and a rule that denies Claude the Slack send tools can stay, since those rules bind Claude and not the pane. Your own `PreToolUse` hooks still apply to it. A draft that tags someone missing from its `tag` line isn't posted, one Slack refuses stays in the pane, and one with files to attach keeps the copy.
- **Sent** takes the draft off the list and moves it into `sent/` inside the drafts folder, so Claude can tell a message you sent from one you threw away. The **trash icon** discards it (moves the file to the Trash). Sent drafts stay for 1 day, then move to the Trash at the next session start; the **Keep sent Slack drafts** option (`/config`, or `pluginConfigs["claudio@claudio"].options.sentDays`: 1, 3, 7, 14 or 30) changes that.
- `SLACK_DRAFTS_DIR` overrides the folder.

**On the phone, in the session itself.** When you follow a session in the Claude mobile app, each saved draft shows as a card under the Write that saved it.

**Before 5.0.0** the phone page was a claude.ai artifact synced through the `ArtifactData` tool, which only works in sessions that have the artifact tools. 5.0.0 removes it, with the **Slack drafts idle sync** option and its `PreToolUse` hook. The first session after the update says so once, clears the page's saved link and moves `~/.config/claudio/slack-drafts-phone-url` (the link copy 4.x kept) to the Trash. Install `slack-drafts-mobile` (`/plugin install slack-drafts-mobile@claudio`) and run `/slack-drafts-mobile` instead. Since its 0.5 it syncs only its Vercel page, so the Slack Drafts pages 4.x published can be deleted from claude.ai.

### Developing the mods

The `slack-drafts-mobile` page's `slack-html.js` is built from `hooks/slack-html.ts`, so the pane and the page share one converter. From `plugins/claudio`, after changing it:

```
npx esbuild@0.24.2 hooks/slack-html.ts --bundle --format=iife --global-name=SlackHtml --target=es2020 --outfile=../slack-drafts-mobile/app/public/slack-html.js
```

Then, once that version of `slack-drafts-mobile` is installed, `/slack-drafts-mobile` redeploys the page when the plugin's copy differs from the deployed one. Check any hooks change with:

```
claude plugin validate .
claude plugin test .
```


## Subagents

### `code-reviewer`

The bundled review agent behind `/pr-review` (launched as `claudio:code-reviewer`). Each parallel instance reviews one focus area — security, correctness, quality, performance, or a specialist pass — and returns confidence-scored, high-signal findings. Not meant to be invoked directly; the skill dispatches it with a full prompt.

## License

MIT
