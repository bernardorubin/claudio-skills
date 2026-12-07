---
name: console-assist
description: Use when the user wants a change made in a web console (a cloud, DNS, domain registrar, auth, payments, store or CMS admin) with you driving the browser and them only signing in and confirming. Looks up how this team signs in to that console first, opens it, waits for the sign-in, checks what depends on anything before staging a delete or revoke, fills everything in up to the final button, then verifies the change took and notes it on the ticket. Triggers on "open the browser and fill things in for me so I can just confirm", "open it where you need me to sign in", "set it up in the console, I'll click save", "stage it in Route 53 / GoDaddy / Stripe / Shopify / Stytch / Vercel", "/console-assist".
---

# Console assist

The user signs in and presses the last button. You do everything around it: find the
right door, open it, stage the change, check it worked, write it down. Every past
failure of this loop was one of four things, and each step below exists to stop one:
the wrong sign-in page, a delete staged next to something still in use, "the toast
said saved", and nobody recording what changed.

## Step 1: Pin the change

One line: which console, what changes (the exact record, key, app or setting), and the
ticket it belongs to, linked. If the ask names several consoles, list them in order and
work them one at a time.

## Step 2: Find how this team signs in

Look before opening any login page. In order, stop at the first that answers:

1. The repo's `CLAUDE.md` (a sign-in or dashboards section).
2. The project's vault, if one is registered in `~/.config/claudio/vaults.json`: the
   service's `wiki/integrations/<service>.md` and any `wiki/playbooks/` page on access.
3. Memory files for the project.

Use what it says: an SSO portal instead of the root form, the shared account and the
password manager it lives in, the role to pick. Never open the generic sign-in page when a
route is recorded. When nothing records it, ask in one line ("AWS: SSO portal or root
login?") and file the answer to the vault at the end (Step 7).

## Step 3: Open it and wait

Open the console in the browser (Chrome MCP; check it's connected first) at the sign-in
page the route names, or the password manager's page when the account lives there. Say in
one line which account to use, then stop until the user says they're signed in.

Never type a password, one-time code or recovery answer, and never read one out of a
password manager: the user does that. After they say signed in, check the page actually
shows the signed-in console, and the right account or organization, before going on.

## Step 4: Before anything destructive, read what depends on it

A delete, revoke, uninstall, rotation, DNS removal or permission downgrade gets checked
first, every time:

- Its usage: last-used time, API call counts, request logs, DNS queries, webhook
  deliveries, whatever the console shows (for a list of similar items, check each one, not
  only the one you think it is).
- Its dependents: which apps, env vars, cron jobs, webhooks or teammates use it. Search the
  code and config too (`git grep` the key's prefix, the hostname, the app name).

Name what depends on it in the same message as the staged change. Anything with live usage
(recent calls, traffic in the last days) is not staged: say what uses it and ask. A shared
token one click from deleted is the failure this step exists for.

## Step 5: Stage it up to the last button

Navigate to the exact page, select the exact item, fill every field, and stop with the
confirming control (Save, Delete, Revoke, Uninstall, Confirm) visible. Then say in one line
what will happen when they press it, and whether it can be undone.

- The user presses irreversible buttons. Press one yourself only when they said so in chat
  for that action.
- Secrets go from the user's clipboard, not through you: when a value must be pasted (a new
  key into an env var), stage the field and let them paste it.
- Multi-step work (a secret rotation, a migration across consoles) goes one step per
  message, and each waits for their "done" before the next.
- Checkboxes, terms and consent dialogs are the user's to accept.

## Step 6: Verify the change took

Never trust the toast. After they confirm, check the post-condition from outside the page
that made it:

- Reload the console and read the item's state.
- DNS: `dig` the name (NXDOMAIN or the new value), from more than one resolver if it matters.
- Domains, apps, keys: the thing it served now answers as expected (`curl -sI` the host, an
  API call with the old key now fails, the app is gone from the list).
- A project or repo: list it again.

If it didn't take, say so and why before anything else.

## Step 7: Write it down

- The ticket (`jira-cli`, or the tracker the repo's `CLAUDE.md` names): a short comment
  saying what changed in which console and how you verified it. No local paths.
- The vault (`vault-keeper`): a sign-in route you had to ask for, a console quirk that cost
  time, or a dependency you found. Facts only, no status.

Then report in a few lines: what changed, how it was verified, and what's left (the next
console, or what waits on someone else's access).

## When access stops you

A missing permission ("only Admins can delete projects", a 403, a view-only seat) ends the
step: name the exact role or permission needed, who on the team can grant it if the vault
or `CLAUDE.md` says, and carry on with the next console. Never route around it.

## Boundaries

- Never types credentials or codes, never accepts terms, never presses an irreversible
  button without the user's word for that action.
- Never stages a destructive change on something with live usage without asking first.
- Purchases, payments and transfers stay with the user.
