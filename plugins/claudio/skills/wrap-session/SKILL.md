---
name: wrap-session
description: Use at end of session when the user wants to do BOTH the worklog write AND the vault sweep in one command — the combined end-of-session wrap-up, which then documents the session's learnings in CLAUDE.md (claude-learn, including skill candidates) and moves the Desktop files the session is done with to the Trash. Triggers on phrases like "wrap up the session", "wrap session", "save session everywhere", "save to worklog and vault", "worklog and vault", "save both", "do both", "log and save the session", "end-of-session save". For only the worklog use [[save-session-to-worklog]]; for only the wiki use [[save-to-vault]].
---

# Wrap Session

One command for the things done at every session end: log **what you did** (worklog, for
standups/invoicing), file **what you learned** (knowledge vault), and teach the next session
(CLAUDE.md learnings, and skills for asks you keep repeating). This skill is a conductor: it
invokes the skills that do each, in order, and reimplements none of them.

## Steps

1. **Worklog** — invoke the [[save-session-to-worklog]] skill, forwarding `$ARGUMENTS`
   to it verbatim (that's the skill that takes freetext notes, `--project`, `--dry`).
2. **Vault** — invoke the [[save-to-vault]] skill. It takes no arguments.
3. **Learnings** — invoke the [[claude-learn]] skill. It writes the session's lessons into the
   right CLAUDE.md, then proposes skills for asks repeated across recent sessions and creates only
   the ones the user picks. This is what keeps learning from depending on the user remembering to
   run it.
4. **Desktop cleanup** — move to the Trash the files and folders on `~/Desktop` and in the
   project's Desktop folder (`desktopFolder` in its `~/.config/claudio/work-status.json` entry,
   when set) that this session created whose job is done, so the Desktop doesn't grow forever. Go by the
   conversation, not by file dates: a path qualifies only if a tool call in this
   session wrote it, and its content has reached where it was going or is no longer
   needed (screenshots or evidence uploaded to the Jira ticket or PR, a
   `pr-description.md` that's now on the PR, a review file whose review is posted,
   a QA recording attached, a session-status or standup file already read).
   - **Keep**: anything the session didn't write (the user's own files and
     screenshots), anything still in use (evidence for a ticket still in QA, a
     `handoff-*.md`, which exists for the next session), worklogs,
     `weekly-summaries/`, and `slack-drafts/` (its pane and the phone page own its
     lifecycle). When unsure, keep it.
   - Trash with `trash <paths>` (`/usr/bin/trash`, macOS 15+), else
     `mv <path> ~/.Trash/`. Never `rm`: the Trash keeps a wrong call recoverable.
5. **Report** — one combined summary: the worklog file + item count, the day's
   `Open:` threads (the worklog skill writes them; say "nothing open" if none), the
   vault pages filed (or "nothing new to file"), the CLAUDE.md updates and skill
   candidates (or "nothing to document"), then what went to the Trash (or "Desktop
   already clean"). Don't repeat each sub-skill's full output.

## Notes

- **Order matters**: worklog first (chronology of the session), vault second (the
  distilled knowledge), learnings third (what changes how the next session works). Run steps 2
  and 3 even if step 1 logged nothing — a session can be
  learning-heavy but commit-light, or vice versa.
- **`--dry`**: if `$ARGUMENTS` contains `--dry`, run the worklog step in its dry-run
  preview, **skip the vault write**, list the CLAUDE.md updates and skill candidates
  without writing them, and list what the cleanup would trash without moving it (dry
  means write nothing anywhere), then stop.
- **No vault registered**: [[save-to-vault]] offers to run `/vault-init` on the spot.
  The worklog step already ran (it falls back to `~/Desktop/`), so a skip loses nothing
  but the wiki sweep. Just relay it.
- ponytail: both sub-skills each git-sync the vault, so a vault project gets two
  commits (worklog, then wiki). Left as-is — separate commits read cleanly; dedupe the
  sync only if it ever becomes a problem.
