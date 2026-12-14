# slack-drafts-mobile

Your `/write-slack-message` drafts on your phone. Every draft saved to `~/Desktop/slack-drafts` (or `SLACK_DRAFTS_DIR`) shows on a phone page, a small app on **your own** Vercel account with Sign in with GitHub. Copy for Slack keeps links and code formatting, the page links the conversation to post in, and Sent and delete there move the file on your Mac (into `sent/` or the Trash). A mod syncs it over plain HTTPS, so it works in every Claude Code session and on any Claude account.

claudio's `/slack-drafts` pane keeps working beside it: both watch the same folder.

## Set up

```
/plugin install slack-drafts-mobile@claudio
/slack-drafts-mobile
```

The skill first asks where your drafts should live (`~/Desktop/slack-drafts` unless you pick another folder) and makes the folder: `/write-slack-message` saves drafts there only when it exists. It needs the Vercel CLI (`pnpm i -g vercel`) and a Vercel login. On your personal account it:

1. Creates a project and a free Upstash Redis store. Adding the store asks you to accept Upstash's Marketplace terms once.
2. Makes a token, keeps it in the macOS keychain, and sets it on the project.
3. Deploys the page.
4. Sets up Sign in with GitHub: you make a GitHub OAuth app (a name, the page's link and the callback link the skill gives you) and paste its client secret into Vercel from your terminal, so it never goes through the chat. Only your GitHub account gets in, checked by its numeric id.
5. On the phone, open the page in Safari, tap Share, Add to Home Screen, open it from the home screen, and tap Sign in with GitHub (the home-screen app keeps its own sign-in, apart from Safari's). Any other browser signs in the same way, and Sign out takes a borrowed one back out (sign out of GitHub there too). A six-digit code from `/slack-drafts-mobile pair` is the fallback.

Run it again to check the setup (after a plugin update that changed the page, this also redeploys it; browsers stay signed in), `/slack-drafts-mobile pair` for a code, and `/slack-drafts-mobile --rotate` for a new token (every browser then signs in again).

Upgrading from 0.3 or 0.4 with the Artifact page: 0.5 syncs only the Vercel page, so run `/slack-drafts-mobile` to set it up (or check the one you already have). The skill drops the old `page` option, and you can delete the Slack Drafts Artifact on claude.ai.

## How it syncs

- A saved draft reaches the page within 3 s.
- Once the drafts span more than one Slack workspace (read from each draft's `post_in` or `tag` link), the page shows a tab per workspace plus All, and remembers the one you picked. A draft with no Slack link shows under every tab. Pages deployed before 0.6 need `/slack-drafts-mobile` again to get the tabs.
- The page refreshes every 15 s and whenever you return to it.
- A Sent or delete tap moves the file within 15 s while Claude Code is open on the Mac. With no session open, the tap waits on the page and the file moves when a session starts.
- The mod only reads the page while a draft it pushed is still there, so an empty page costs no requests.

The page never reaches the Mac: a tap only marks the draft, and the mod moves the file. The token lives in the keychain (service `claudio-slack-drafts-mobile`), never in a plain file. A GitHub sign-in hands the browser a one-time, 60-second handoff that it trades for the token; the token itself never goes in a URL. macOS only.

## Developing

- Mod: `hooks/register.tsx`. Check it with `claude plugin validate .` and `claude plugin test .` from this folder.
- Page backend: `app/api/drafts.ts`. Test it with `node --test app/check-drafts.ts` (Node 22.18+; 22.6 to 22.17 need `--experimental-strip-types`).
- Page: `app/public/index.html`. Its `slack-html.js` is built from `plugins/claudio/hooks/slack-html.ts`, the converter claudio's pane uses (command in the claudio README's Developing the mods).
