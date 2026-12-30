---
name: wrap-session
description: Use at end of session when the user wants to do BOTH the worklog write AND the vault sweep in one command — the combined end-of-session wrap-up, which then documents the session's learnings in CLAUDE.md (claude-learn, including skill candidates) and moves finished files in the project's Desktop folder to the Trash and deletes the session's merged local git branches. Triggers on phrases like "wrap up the session", "wrap session", "save session everywhere", "save to worklog and vault", "worklog and vault", "save both", "do both", "log and save the session", "end-of-session save". For only the worklog use [[save-session-to-worklog]]; for only the wiki use [[save-to-vault]].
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
4. **Cleanup** — move the files whose job is done to the Trash, so nothing piles up.
   <!-- Copy of the Desktop-folder rule: canonical in work-status-setup "Step 6". Keep in sync. -->
   The project's folder is the `desktopFolder` of its entry in
   `~/.config/claudio/work-status.json` (the entry whose key is the working directory or its
   closest parent).
   - **The project's folder, when set**: go through everything in it, including what earlier
     sessions left. Skip hidden files and its `keep/` folder.
     - Named as these skills name things, with a ticket or PR (`ACME-12-screenshots/`,
       `ACME-12-prod-evidence/`, `pr-review-88.md`, `handoff-ACME-12.md`): read that ticket's
       or PR's status now, from the tracker or GitHub. Done, closed or merged: trash. Still
       open: keep.
     - Anything else a tool call in this session wrote: trash it once its content reached
       where it was going or was read (an attached recording, a standup already given).
     - Everything left over (an earlier session's or the user's own): never trash it unasked.
       List it in the report with one question: which can go? Move what the user keeps into
       the folder's `keep/`, so the next wrap doesn't ask about it again.
   - **`~/Desktop` itself**: touch only what a tool call in this session wrote there. With a
     project folder set, move what is still needed into that folder and trash the rest. Without
     one, apply the rules above to those files only.
   - **Always keep, whatever the rules above say**: a `handoff-*.md` this session wrote for
     a session that hasn't started yet, worklogs, `weekly-summaries/`,
     `slack-drafts/` (its pane and the phone page own its lifecycle), other projects'
     folders, and a ticket or PR whose status you couldn't read.
   - Trash with `trash <paths>` (`/usr/bin/trash`, macOS 15+), else
     `mv <path> ~/.Trash/`. Never `rm`: the Trash keeps a wrong call recoverable.
5. **Branches** — delete the local git branches this session created whose work has landed, in
   every repo it worked in. Only branches a tool call in this session created (by you or a
   subagent); never an earlier session's, the user's own, or a base branch (`main`, `master`,
   `staging`, `develop`, `production`).
   - `git fetch origin` first, then read each branch's PRs now:
     `gh pr list -R <owner/repo> --head <branch> --state all --json number,state,baseRefName,headRefOid`.
   - **Delete** when no PR is open and every local commit has landed: the branch is an ancestor of
     `origin/<base>`, or, for a squash or rebase merge, of a merged PR's `headRefOid`
     (`git merge-base --is-ancestor <branch> <sha>`).
   - **Keep** it, and say why, when a PR is open, it has commits no merged PR holds, it merged to
     staging but still has to go to production, it is checked out in another worktree, or a check
     failed. A PR closed without merging: ask.
   - Checked out in this session's checkout: only with a clean tree, `git switch <base>` and
     `git pull --ff-only` first. If the switch fails, keep the branch.
   - Delete with `git branch -D <branch>` (`-d` refuses squash merges) once the check above
     passed, and note the SHA it prints: `git branch <branch> <sha>` brings it back. Local only:
     never delete the remote branch or remove a worktree here.
6. **Report** — one combined summary: the worklog file + item count, the day's
   `Open:` threads (the worklog skill writes them; say "nothing open" if none), the
   vault pages filed (or "nothing new to file"), the CLAUDE.md updates and skill
   candidates (or "nothing to document"), then what went to the Trash, what stays and why,
   and the leftovers to ask about (or "already clean"), and the branches deleted (with their
   SHAs) and kept. Don't repeat each sub-skill's full output.

## Notes

- **Order matters**: worklog first (chronology of the session), vault second (the
  distilled knowledge), learnings third (what changes how the next session works). Run steps 2
  and 3 even if step 1 logged nothing — a session can be
  learning-heavy but commit-light, or vice versa.
- **`--dry`**: if `$ARGUMENTS` contains `--dry`, run the worklog step in its dry-run
  preview, **skip the vault write**, list the CLAUDE.md updates and skill candidates
  without writing them, and list what the cleanup would trash and which
  branches it would delete without doing either (dry
  means write nothing anywhere), then stop.
- **No vault registered**: [[save-to-vault]] offers to run `/vault-init` on the spot.
  The worklog step already ran (it falls back to `~/Desktop/`), so a skip loses nothing
  but the wiki sweep. Just relay it.
- ponytail: both sub-skills each git-sync the vault, so a vault project gets two
  commits (worklog, then wiki). Left as-is — separate commits read cleanly; dedupe the
  sync only if it ever becomes a problem.
