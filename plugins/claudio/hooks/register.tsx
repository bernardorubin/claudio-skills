import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionContextUsage, SessionRateLimit } from 'claude-code'

import type { BoardIssue, BoardPr, BoardSnap, Draft, Flash, RecentPerson, UsageSnap, WaitingRow } from '../types'
import { JIRA_FIELDS, JQL, STALE_MS, TRACKER_LISTS, hostOf, mcpText, workspaceKey, parseTrackerList, prLabel, ageOf, groupWaiting, mergePeople, ownersFromRemotes, reasonSummary, parseIssues, parsePrs, peopleOf, pickerPeople, projectFor, repliedPrompt, waitingRowFromDraft, workspaceOf, draftsInScope, byWorkspace } from './board'
import type { BoardJiraMcp, BoardProject, BoardTracker, WaitingItem } from './board'
import { MENTION, clipboardScript, labelOf, mentionBlocks, splitDraft } from './slack-html'
import { sendOf } from './slack-send'
import type { Send } from './slack-send'
import { captionOf, lookOf, mascotOf, mascotPx, mascotSvg, moodOf, petColor, petFrame, signatureOf } from './pet'
import type { Mascot } from './pet'
import { MARKET_URL, isNewer, publishedVersion, updateNote } from './update-check'
import { BAR_PX, GREEN, ROW_PX, bar, svgBar, timeLeft, tokens, tone } from './usage-bars'

// Three mods in one module: the engine loads one hooks module per plugin, allows
// one unmatched session.start hook, and never follows $ across an import, so
// every hook and every helper that takes $ lives here.

// ── slack-drafts: the /slack-drafts pane ──

const PANE = 'slack-drafts'
const drafts = atom({ plugin: 'claudio', key: 'drafts' } as const, [])
// The open project's Slack workspace key (`unsorted` when it names none), so the pane shows that
// workspace's drafts; `allDrafts` adds every other workspace's.
const draftScope = atom({ plugin: 'claudio', key: 'draftScope' } as const, 'unsorted')
const allDrafts = atom({ plugin: 'claudio', key: 'allDrafts' } as const, false)
// The channels the open project lets the pane post to, through which Slack MCP server; null for none.
const slackSend = atom({ plugin: 'claudio', key: 'slackSend' } as const, null)

const home = async ($: EngineInterface) => (await $.env.get('HOME')) ?? ''
const dirOf = async ($: EngineInterface) =>
  (await $.env.get('SLACK_DRAFTS_DIR')) ?? `${await home($)}/Desktop/slack-drafts`

const signature = (files: { name: string; mtimeMs: number }[]) => files.map(f => `${f.name}@${f.mtimeMs}`).join('|')

// Reads the draft files only when the folder's names or mtimes moved, so polling it is cheap. The
// settings are read every time: they change on their own, and the held drafts outlive a reload.
const refresh = async ($: EngineInterface) => {
  const settings = await draftSettingsOf($)
  if (settings !== null) {
    if ((await read($, draftScope)) !== settings.scope) await update($, draftScope, () => settings.scope)
    if (JSON.stringify(await read($, slackSend)) !== JSON.stringify(settings.send)) await update($, slackSend, () => settings.send)
  }
  const dir = await dirOf($)
  const entries = await $.fs.list(dir).catch(() => [])
  const mds = entries.filter(f => f.kind === 'file' && f.name.endsWith('.md')).sort((a, b) => b.mtimeMs - a.mtimeMs)
  const held = await read($, drafts)
  if (signature(mds) === signature(held)) return held
  // a draft moved between the listing and the read (another session, the phone mod) drops out until the next poll
  const found = await Promise.all(
    mds.map(async f => {
      const text = await $.fs.read(`${dir}/${f.name}`).catch(() => null)
      return text === null ? [] : [{ name: f.name, path: `${dir}/${f.name}`, mtimeMs: f.mtimeMs, text }]
    }),
  )
  const list: Draft[] = found.flat()
  await update($, drafts, () => list)
  return list
}

// Copies the message alone; the where-to-post header stays behind.
const copyForSlack = async ($: EngineInterface, d: Draft) => {
  const { body } = splitDraft(d.text)
  const rich = await $.process.run(['osascript', '-e', clipboardScript(body)]).catch(() => null)
  if (rich?.exitCode === 0) return $.ui.toast(`Copied ${labelOf(d.name).who} draft for Slack`)
  await $.process.run(['pbcopy'], { stdin: body })
  $.ui.toast('Copied as plain text (the Slack-safe copy failed)')
}

// Posts a draft to a channel the project lists in `slackSend`, as shown on the card, when the user
// presses Send. $.tool.call and not $.mcp.call, so the user's own PreToolUse hooks can still refuse it.
// A posted name stays in `posted`, so a draft that couldn't be moved to sent/ can't go out twice.
const posted = new Set<string>()
const sendLabel = (to: Send) => `${to.thread === undefined ? 'Send to' : 'Reply in'} ${to.name}`
const postDraft = async ($: EngineInterface, d: Draft, mcp: string, to: Send) => {
  if (posted.has(d.name)) return
  if (to.unknown.length > 0) return $.ui.toast(`Not sent: the draft's tag line doesn't cover ${to.unknown.join(', ')}`)
  posted.add(d.name)
  const tool = `mcp__${mcp.replace(/[^\w-]/g, '_')}__slack_send_message` as const
  const consent = `The user pressed "${sendLabel(to)}" on the draft ${d.name}`
  const r = await $.tool
    .call({ tool, consent, channel_id: to.channel, message: to.text, ...(to.thread === undefined ? {} : { thread_ts: to.thread }) })
    .catch((e: unknown) => ({ deny: messageOf(e) }))
  const failed = r.deny ?? ('isError' in r && r.isError ? (r.text ?? 'it answered an error') : null)
  if (failed !== null) {
    posted.delete(d.name)
    return $.ui.toast(`Slack didn't confirm the post: ${failed}. Check ${to.name} before you send it again`)
  }
  const moved = await moveToSent($, d)
  $.ui.toast(moved.exitCode === 0 ? `Posted to ${to.name}` : `Posted to ${to.name}, but the draft could not be moved: ${moved.stderr.trim()}`)
  await refresh($)
}

// Selects the file in Finder, ready to drag into the Slack message.
const revealAttachment = async ($: EngineInterface, path: string) => {
  const full = path.replace(/^~(?=\/)/, await home($))
  const r = await $.process.run(['open', '-R', full])
  $.ui.toast(r.exitCode === 0 ? `Showing ${full.split('/').pop()} in Finder: drag it into Slack` : `Could not find ${full}`)
}

// ponytail: moved to ~/.Trash, not unlinked, so a misclick is recoverable from Finder
const moveToTrash = async ($: EngineInterface, d: Draft) =>
  $.process.run(['mv', d.path, `${await home($)}/.Trash/${d.name.replace(/\.md$/, '')} ${Date.now()}.md`])

const trash = async ($: EngineInterface, d: Draft) => {
  const r = await moveToTrash($, d)
  $.ui.toast(r.exitCode === 0 ? `Moved ${d.name} to the Trash` : `Could not delete: ${r.stderr.trim()}`)
  await refresh($)
}

// Sent keeps the draft in sent/ so a skill can tell a sent message from a
// discarded one; touch stamps the send time the prune reads.
const sentDirOf = async ($: EngineInterface) => `${await dirOf($)}/sent`
const moveToSent = async ($: EngineInterface, d: Draft) => {
  const dir = await sentDirOf($)
  const made = await $.process.run(['mkdir', '-p', dir])
  if (made.exitCode !== 0) return made
  const to = `${dir}/${d.name}`
  const r = await $.process.run(['mv', d.path, to])
  if (r.exitCode === 0) await $.process.run(['touch', to])
  return r
}

const markSent = async ($: EngineInterface, d: Draft) => {
  const r = await moveToSent($, d)
  $.ui.toast(r.exitCode === 0 ? `Marked the ${labelOf(d.name).who} draft as sent` : `Could not mark it sent: ${r.stderr.trim()}`)
  await refresh($)
}

// ponytail: one pass per session start, to the Trash like a discard; a timer if sessions ever run for weeks
const DAY_MS = 86_400_000
const pruneSent = async ($: EngineInterface, days: number) => {
  if (!(days > 0)) return
  const dir = await sentDirOf($)
  const cutoff = (await $.clock.now()) - days * DAY_MS
  const old = (await $.fs.list(dir).catch(() => [])).filter(f => f.kind === 'file' && f.name.endsWith('.md') && f.mtimeMs < cutoff)
  await Promise.all(old.map(f => moveToTrash($, { name: f.name, path: `${dir}/${f.name}`, mtimeMs: f.mtimeMs, text: '' })))
}

const open = ($: EngineInterface, focus: boolean) =>
  $.ui.open({ id: PANE, title: 'Slack drafts', closeOnEscape: true, ...(focus ? { focus: true as const } : {}) })

const startSlackDrafts = async ($: EngineInterface, sentDays: number) => {
  await $.command.register({ name: 'slack-drafts', description: 'Show your Slack drafts in a pane' })
  await pruneSent($, sentDays).catch(() => undefined)
  await refresh($)
  // Each session holds its own list, so a save or delete made in another session
  // shows here on the next tick. ponytail: a 3s poll of one small folder; a file
  // watcher if the engine ever grows one
  $.clock.every(3_000, () => void refresh($).catch(() => undefined))
}

// ── work status: the /work-status pane, what's in progress, what waits on whom, what's next ──

const BOARD = 'work-status'
const board = atom({ plugin: 'claudio', key: 'board' } as const, null)
const waiting = atom({ plugin: 'claudio', key: 'waiting' } as const, [])
// The person groups folded shut in Blocked and Handed off, kept in the store for the next session.
const folded = atom({ plugin: 'claudio', key: 'folded' } as const, [])
// The open tab, kept in the store so the next session opens on it.
const tab = atom({ plugin: 'claudio', key: 'tab' } as const, 'progress')
// The rows opened to their full text and details, for this session.
const expanded = atom({ plugin: 'claudio', key: 'expanded' } as const, [])
// People the user messaged lately, from their sent drafts, for the person pickers.
const people = atom({ plugin: 'claudio', key: 'people' } as const, [])
// Bumped after a dropdown pick: the redraw puts each dropdown back on its action's name.
const picks = atom({ plugin: 'claudio', key: 'picks' } as const, 0)
// Why the Slack asks file couldn't be read, shown on the Blocked tab until a scan reads it again.
const waitingError = atom({ plugin: 'claudio', key: 'waitingError' } as const, null)

const configDir = async ($: EngineInterface) => `${await home($)}/.config/claudio`

// jira-curl lives in ~/.local/bin and gh in Homebrew's bin, which a mod's PATH may not include.
const runCli = async ($: EngineInterface, argv: string[]) => {
  const h = await home($)
  return $.process.run(argv, { env: { HOME: h, PATH: `${h}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin` } })
}
const output = (r: { exitCode: number; stdout: string; stderr: string }, cli: string) => {
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `${cli} exited ${r.exitCode}`)
  return r.stdout
}
const messageOf = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason))

const jiraSearch = async ($: EngineInterface, instance: string, jql: string) =>
  parseIssues(output(await runCli($, ['jira-curl', instance, 'GET', `/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=${JIRA_FIELDS}&maxResults=50`]), 'jira-curl'))

// Jira through the Atlassian plugin's MCP server, for a project with no jira-curl instance; the site's host
// is its cloudId, and the "full" view carries the issue links.
const jiraMcpSearch = async ($: EngineInterface, mcp: BoardJiraMcp, jql: string) => {
  try {
    // connect answers the name call takes, or why the server isn't there (not signed in, unknown)
    const link = await $.mcp.connect(mcp.server)
    if (!link.isConnected) throw new Error(link.message)
    const answer = await $.mcp.call(link.server, 'searchJiraIssuesUsingJql', { cloudId: new URL(mcp.site).host, jql, fields: JIRA_FIELDS.split(','), maxResults: 50, view: 'full' })
    return parseIssues(mcpText(answer), mcp.site)
  } catch (e) {
    throw new Error(`Atlassian MCP: ${messageOf(e)}`)
  }
}

// Any other tracker: its command, once per list. Its auth lives where the command reads it (a
// keychain item, the tool's own login), never in work-status.json.
const trackerList = async ($: EngineInterface, tracker: BoardTracker, list: string) => {
  try {
    return parseTrackerList(output(await runCli($, ['/bin/zsh', '-c', `${tracker.command} ${list}`]), tracker.name))
  } catch (e) {
    throw new Error(`${tracker.name}: ${messageOf(e)}`)
  }
}

// Per-project settings in ~/.config/claudio/work-status.json, picked by the session's folder: which
// tracker (a jira-curl instance, the Atlassian MCP, or a tracker command), which GitHub owners' PRs, and the tracker
// board's link. A folder with no entry still gets the pane: PRs from the owners in its git remotes,
// and the Slack asks. A file that doesn't parse is an error to show, not a project to set up.
const boardProject = async ($: EngineInterface): Promise<{ project: BoardProject; configured: boolean; error: string | null }> => {
  const cwd = await $.session.cwd()
  const raw = await $.fs.read(`${await configDir($)}/work-status.json`).catch(() => '')
  if (raw.trim() !== '') {
    let config: Parameters<typeof projectFor>[0]
    try {
      config = JSON.parse(raw) as Parameters<typeof projectFor>[0]
    } catch (e) {
      return { project: {}, configured: true, error: `work-status.json doesn't parse: ${messageOf(e)}` }
    }
    const project = projectFor(config, cwd)
    if (project !== null) return { project, configured: true, error: null }
  }
  const remotes = await runCli($, ['git', '-C', cwd, 'remote', '-v']).catch(() => null)
  return { project: { githubOwners: remotes?.exitCode === 0 ? ownersFromRemotes(remotes.stdout) : [] }, configured: false, error: null }
}

// Each list on its own: one failing (a timeout, an expired sign-in) shows its error while the others
// still draw.
const settleLists = async (lists: Promise<BoardIssue[]>[]) => {
  const done = await Promise.allSettled(lists)
  const errors = [...new Set(done.flatMap(d => (d.status === 'rejected' ? [messageOf(d.reason)] : [])))]
  return { lists: done.map(d => (d.status === 'fulfilled' ? d.value : [])), error: errors.length > 0 ? errors.join('; ') : null }
}

// A Jira with no Blocked status rejects the Blocked list's JQL: that site has nothing blocked.
const unlessNoBlocked = (lists: Promise<BoardIssue[]>[]) =>
  lists.map((p, i) => (TRACKER_LISTS[i] === 'blocked' ? p.catch((e: unknown) => (/does not exist for the field 'status'/.test(messageOf(e)) ? [] : Promise.reject(e))) : p))

const refreshBoard = async ($: EngineInterface) => {
  const { project, configured, error } = await boardProject($)
  const { jiraInstance, jiraMcp, tracker, githubOwners = [], boardUrl, boardName, slackWorkspace, people: listed = [] } = project
  const trackerName = jiraInstance !== undefined || jiraMcp !== undefined ? 'Jira' : (tracker?.name ?? null)
  const tickets = async (): Promise<{ lists: BoardIssue[][]; error: string | null }> => {
    if (error !== null) return { lists: [], error }
    if (jiraInstance !== undefined) return settleLists(unlessNoBlocked(TRACKER_LISTS.map(list => jiraSearch($, jiraInstance, JQL[list]))))
    if (jiraMcp !== undefined) return settleLists(unlessNoBlocked(TRACKER_LISTS.map(list => jiraMcpSearch($, jiraMcp, JQL[list]))))
    if (tracker !== undefined) return settleLists(TRACKER_LISTS.map(list => trackerList($, tracker, list)))
    // no tracker is a choice, not a failure: the pane says so in its ticket tabs
    return { lists: [], error: null }
  }
  const owners = githubOwners.flatMap(o => ['--owner', o])
  // a folder with no settings and no GitHub remote names no owners: show no PRs rather than every repo's
  const github = !configured && githubOwners.length === 0 ? Promise.resolve([]) : runCli($, ['gh', 'search', 'prs', '--author=@me', '--state=open', ...owners, '--limit', '50', '--json', 'number,title,url,isDraft,updatedAt,repository']).then(r =>
    parsePrs(output(r, 'gh')),
  )
  const [t, g] = await Promise.all([tickets(), github.then(prs => ({ prs, error: null }), (e: unknown) => ({ prs: [], error: messageOf(e) }))])
  const [inProgress = [], toDo = [], blocked = [], handedOff = []] = t.lists
  const snap: BoardSnap = {
    inProgress: inProgress.filter(i => !/^blocked$/i.test(i.status)),
    toDo,
    blocked,
    handedOff,
    prs: g.prs,
    trackerName,
    trackerError: t.error,
    githubError: g.error,
    boardUrl: boardUrl ?? null,
    boardName: boardName ?? null,
    slackWorkspace: slackWorkspace ?? null,
    people: listed,
    configured,
    owners: githubOwners,
    at: await $.clock.now(),
  }
  await update($, board, () => snap)
}

// Slack asks still waiting on a reply, one file per Slack workspace
// (~/.config/claudio/work-status/slack/<workspace>.json), so a project only ever reads its own
// workspace's asks; a draft with no Slack link goes to unsorted.json, which only a project with no
// workspace shows. seen.json is the one ledger of sent drafts already sorted, since sent drafts move
// to the Trash after a day. /slack-triage and /handle-slack edit these files too.
type AsksFile = { rows: WaitingRow[]; people: RecentPerson[] }
const slackDir = async ($: EngineInterface) => `${await configDir($)}/work-status/slack`
// No file yet is an empty one. A file that doesn't parse throws, so nothing overwrites it: that
// includes an empty file, which is another writer mid-write as often as a broken one.
const readJson = async ($: EngineInterface, path: string): Promise<Record<string, unknown> | null> => {
  const raw = await $.fs.read(path).catch(() => null)
  if (raw === null) return null
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error(`${path.split('/').pop() ?? path} doesn't parse`)
  }
}
const readAsks = async ($: EngineInterface, key: string): Promise<AsksFile> => {
  const f = await readJson($, `${await slackDir($)}/${key}.json`)
  if (f === null) return { rows: [], people: [] }
  if (!Array.isArray(f.rows)) throw new Error(`${key}.json has no rows list`)
  return { rows: f.rows as WaitingRow[], people: Array.isArray(f.people) ? (f.people as RecentPerson[]) : [] }
}
const writeAsks = async ($: EngineInterface, key: string, f: AsksFile) => $.fs.write(`${await slackDir($)}/${key}.json`, `${JSON.stringify(f, null, 2)}\n`)
const readSeen = async ($: EngineInterface): Promise<string[]> => {
  const f = await readJson($, `${await slackDir($)}/seen.json`)
  return f !== null && Array.isArray(f.seen) ? f.seen.filter((n): n is string => typeof n === 'string') : []
}
const writeSeen = async ($: EngineInterface, seen: string[]) => $.fs.write(`${await slackDir($)}/seen.json`, `${JSON.stringify({ seen }, null, 2)}\n`)

// The drafts pane's settings, read again on every refresh: its scope (the open
// project's workspace key, `unsorted` when it names none or there is no work-status.json) and the
// channels it may post to. null when the file doesn't parse right now (mid-write), so the pane keeps
// its last scope instead of showing every workspace.
const draftSettingsOf = async ($: EngineInterface) => {
  const raw = await $.fs.read(`${await configDir($)}/work-status.json`).catch(() => '')
  if (raw.trim() === '') return { scope: 'unsorted', send: null }
  try {
    const project = projectFor(JSON.parse(raw) as Parameters<typeof projectFor>[0], await $.session.cwd())
    const send = project?.slackSend
    // hand-edited: a half-filled setting means no Send button, not a pane that can't draw
    return { scope: workspaceKey(project?.slackWorkspace ?? null), send: send?.mcp && send.channels ? send : null }
  } catch {
    return null
  }
}

// The open project's asks file: its Slack workspace's, or unsorted.json for a project that names none.
const projectAsksKey = async ($: EngineInterface) => {
  const raw = await $.fs.read(`${await configDir($)}/work-status.json`).catch(() => '')
  try {
    return workspaceKey(raw.trim() === '' ? null : (projectFor(JSON.parse(raw) as Parameters<typeof projectFor>[0], await $.session.cwd())?.slackWorkspace ?? null))
  } catch {
    return 'unsorted'
  }
}

// 6.2 kept every workspace's asks in one waiting-on.json; sort it into the per-workspace files once.
const moveOldAsks = async ($: EngineInterface) => {
  const old = `${await configDir($)}/waiting-on.json`
  const f = await readJson($, old)
  if (f === null) return
  const rows = Array.isArray(f.rows) ? (f.rows as WaitingRow[]) : []
  const folks = Array.isArray(f.people) ? (f.people as RecentPerson[]) : []
  const keys = new Set([...rows.map(r => workspaceKey(hostOf(r.whereUrl))), ...folks.map(p => workspaceKey(p.workspace))])
  for (const key of keys) {
    const into = await readAsks($, key)
    const ids = new Set(into.rows.map(r => r.id))
    await writeAsks($, key, {
      rows: [...into.rows, ...rows.filter(r => workspaceKey(hostOf(r.whereUrl)) === key && !ids.has(r.id))],
      people: mergePeople(into.people, folks.filter(p => workspaceKey(p.workspace) === key)),
    })
  }
  const seen = Array.isArray(f.seen) ? f.seen.filter((n): n is string => typeof n === 'string') : []
  await writeSeen($, [...new Set([...(await readSeen($)), ...seen])])
  await $.process.run(['mv', old, `${old}.moved`])
}

// New sent drafts go to their workspace's file, and the open project's asks older than 30 days
// leave it; a change another skill made shows on the next pass. A draft that can't be read yet is
// tried again next time.
const scanSent = async ($: EngineInterface) => {
  await moveOldAsks($)
  const seen = await readSeen($)
  const dir = await sentDirOf($)
  const listed = await $.fs.list(dir).catch(() => null)
  const drafts = (listed ?? []).filter(x => x.kind === 'file' && x.name.endsWith('.md'))
  const fresh = drafts.filter(x => !seen.includes(x.name))
  const sent = (await Promise.all(fresh.map(async x => ({ x, md: await $.fs.read(`${dir}/${x.name}`).catch(() => null) })))).flatMap(s =>
    s.md === null ? [] : [{ x: s.x, md: s.md }],
  )
  const byKey = new Map<string, typeof sent>()
  for (const s of sent) byKey.set(workspaceKey(workspaceOf(s.md)), [...(byKey.get(workspaceKey(workspaceOf(s.md))) ?? []), s])
  for (const [key, list] of byKey) {
    const f = await readAsks($, key)
    await writeAsks($, key, {
      rows: [...f.rows, ...list.flatMap(({ x, md }) => waitingRowFromDraft(x.name, md, x.mtimeMs) ?? [])],
      people: mergePeople(f.people, list.flatMap(({ x, md }) => peopleOf(x.name, md).map(name => ({ name, at: x.mtimeMs, workspace: workspaceOf(md) })))),
    })
  }
  // seen keeps the drafts still in the folder, so it never forgets one that's there
  const names = new Set(drafts.map(x => x.name))
  const nextSeen = [...seen, ...sent.map(s => s.x.name)].filter(n => listed === null || names.has(n))
  if (JSON.stringify(nextSeen) !== JSON.stringify(seen)) await writeSeen($, nextSeen)
  const key = await projectAsksKey($)
  const mine = await readAsks($, key)
  const now = await $.clock.now()
  const current = mine.rows.filter(r => r.since <= 0 || now - r.since <= STALE_MS)
  if (current.length !== mine.rows.length) await writeAsks($, key, { ...mine, rows: current })
  if (JSON.stringify(await read($, waiting)) !== JSON.stringify(current)) await update($, waiting, () => current)
  if (JSON.stringify(await read($, people)) !== JSON.stringify(mine.people)) await update($, people, () => mine.people)
}

// A scan whose failure shows on the Blocked tab, and clears once a scan reads the file again.
const scan = ($: EngineInterface) =>
  scanSent($).then(
    () => update($, waitingError, () => null),
    (e: unknown) => update($, waitingError, () => `Slack asks: ${messageOf(e)}`),
  )

const markAnswered = async ($: EngineInterface, id: string) => {
  const key = await projectAsksKey($)
  const f = await readAsks($, key)
  const rows = f.rows.filter(r => r.id !== id)
  await writeAsks($, key, { ...f, rows })
  await update($, waiting, () => rows)
}

const toggleFold = async ($: EngineInterface, id: string) => {
  const now = await read($, folded)
  const next = now.includes(id) ? now.filter(s => s !== id) : [...now, id]
  await update($, folded, () => next)
  await $.store.set('workStatusFolded', next)
}

const pickTab = async ($: EngineInterface, id: string) => {
  await update($, tab, () => id)
  await $.store.set('workStatusTab', id)
}

const toggleOpen = async ($: EngineInterface, row: string) => {
  const now = await read($, expanded)
  await update($, expanded, () => (now.includes(row) ? now.filter(r => r !== row) : [...now, row]))
}

// The first open in a folder with no settings starts its setup, once: a project you chose not to
// set up isn't asked again (the pane's Set up button still runs it).
const needsSetup = async ($: EngineInterface) => {
  const { configured, error } = await boardProject($)
  if (configured || error !== null) return false
  const cwd = await $.session.cwd()
  const saved = await $.store.get('workStatusSetupOffered').catch(() => undefined)
  const offered = Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string') : []
  if (offered.includes(cwd)) return false
  await $.store.set('workStatusSetupOffered', [...offered, cwd])
  return true
}

const startBoard = async ($: EngineInterface, interactive: boolean) => {
  await $.command.register({ name: 'work-status', description: "Show your work's status: what's in progress, blocked, handed off and next" })
  const saved = await $.store.get('workStatusFolded').catch(() => undefined)
  if (Array.isArray(saved)) await update($, folded, () => saved.filter((s): s is string => typeof s === 'string'))
  const savedTab = await $.store.get('workStatusTab').catch(() => undefined)
  if (typeof savedTab === 'string') await update($, tab, () => savedTab)
  // the scan records sent drafts before they go to the Trash, so it runs pane or no pane
  $.clock.every(60_000, () => void scan($))
  // ponytail: the tracker and GitHub calls run only while the pane is up; a webhook if the engine ever takes one
  $.clock.every(300_000, async () => {
    if ((await $.ui.panes()).some(p => p.id === BOARD && p.isPlaced)) await refreshBoard($).catch(() => undefined)
  })
  if (interactive) void refreshBoard($).catch(() => undefined)
  await scan($)
}

// The buttons run their command as the user would type it (`$.command.run`; a running turn finishes first).
// Two rows: Ship it and the session commands, then the person pickers and Triage.
const SOMEONE_ELSE = '__someone_else__'
const SESSION_COMMANDS = [
  ['🚀 Ship it', '/shipit'],
  ['🎁 Wrap session', '/wrap-session'],
  ['🤝 Handoff', '/handoff'],
  ['📝 Standup', '/standup'],
  ['🧾 Session status', '/session-status'],
  ['📊 Week summary', '/standup week'],
] as const
const TRIAGE_COMMANDS = [
  ['Everything', '/super-triage'],
  ['Slack', '/slack-triage'],
  ['Inbox', '/inbox-triage'],
  ['Figma', '/figma-triage'],
  ['Vercel', '/vercel-triage'],
] as const

// ── first run: point a new install at /vault-init ──

// Most skills read or write the project's vault, and a new install has none.
// ponytail: one toast per install, and only while no vault registry exists at all
const nudgeVault = async ($: EngineInterface) => {
  if (await $.store.get('vaultNudged')) return
  const registry = await $.fs.read(`${await home($)}/.config/claudio/vaults.json`).catch(() => null)
  if (registry !== null) return
  $.ui.toast('claudio: run /vault-init in your project so its skills keep a memory', { timeoutMs: 15_000 })
  await $.store.set('vaultNudged', true)
}

// An update skips the install screen that lists new options, so the pet says so once.
// ponytail: one toast per install, and only while the Pet option is off
const nudgePet = async ($: EngineInterface) => {
  if (await $.store.get('petNudged')) return
  $.ui.toast('claudio: turn on the new Pet option in /config to see whether Claude is working, waiting on you, or needs you', {
    timeoutMs: 15_000,
  })
  await $.store.set('petNudged', true)
}

// 5.0.0 retired the claude.ai phone page; anyone who had one hears it once, and its link copy goes to the Trash.
const OLD_PHONE_KEYS = ['phonePage', 'syncedPages', 'syncedUrl', 'synced', 'phonePulledAt', 'phoneAskedAt']
const retirePhonePage = async ($: EngineInterface) => {
  if (!(await $.store.get('phonePage')) && !(await $.store.get('syncedUrl'))) return
  await Promise.all(OLD_PHONE_KEYS.map(key => $.store.delete(key)))
  const h = await home($)
  await $.process.run(['mv', `${h}/.config/claudio/slack-drafts-phone-url`, `${h}/.Trash/slack-drafts-phone-url ${Date.now()}`]).catch(() => undefined)
  $.ui.toast('claudio 5.0.0 retired the claude.ai phone page. For drafts on your phone: /plugin install slack-drafts-mobile@claudio, then /slack-drafts-mobile', {
    timeoutMs: 15_000,
  })
}

// ── update check: a newer published claudio than this install ──

// The newer published version, or null; the pet shows it on your turn.
const outdated = atom({ plugin: 'claudio', key: 'outdated' } as const, null)
const HOUR_MS = 3_600_000

// One fetch a day across every session (the stamp is in the shared store); the
// hourly tick only re-reads it, so a session left open for days still hears.
const checkForUpdate = async ($: EngineInterface, showPet: boolean) => {
  const now = await $.clock.now()
  const checkedAt = await $.store.get('updateCheckedAt')
  if (typeof checkedAt !== 'number' || now - checkedAt >= DAY_MS) {
    const r = await $.http.fetch(MARKET_URL).catch(() => null)
    const found = r?.ok ? publishedVersion(r.text) : null
    if (found !== null) {
      await $.store.set('latestVersion', found)
      await $.store.set('updateCheckedAt', now)
    }
  }
  const latest = await $.store.get('latestVersion')
  const manifest = await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`).catch(() => '{}')
  const installed = (JSON.parse(manifest) as { version?: unknown }).version
  const next = isNewer(latest, installed) ? (latest as string) : null
  if ((await read($, outdated)) !== next) await update($, outdated, () => next)
  if (!showPet) $.ui.status(next === null ? undefined : updateNote(next))
  if (next !== null && (await $.store.get('updateToasted')) !== next) {
    $.ui.toast(updateNote(next), { timeoutMs: 15_000 })
    await $.store.set('updateToasted', next)
  }
}

const startUpdateCheck = async ($: EngineInterface, showPet: boolean) => {
  await checkForUpdate($, showPet).catch(() => undefined)
  $.clock.every(HOUR_MS, () => void checkForUpdate($, showPet).catch(() => undefined))
}

// ── usage-bars: the context and 5-hour limit band above the prompt ──

const snap = atom({ plugin: 'claudio', key: 'snap' } as const, null)

const saveUsage = async (
  $: EngineInterface,
  u: { context: SessionContextUsage; rateLimits: SessionRateLimit[] },
) => {
  const next: UsageSnap = {
    context: u.context,
    fiveHour: u.rateLimits.find(r => r.kind === 'five_hour') ?? null,
    now: await $.clock.now(),
  }
  await update($, snap, () => next)
}

const startUsageBars = async ($: EngineInterface) => {
  await saveUsage($, await $.session.usage())
  // ponytail: 60s tick only so the reset countdown moves while idle
  $.clock.every(60_000, () => void $.session.usage().then(u => saveUsage($, u)))
}

// ── pet: the band's right side, showing whether Claude works, waits on you, or is blocked ──

// The tool whose call waits on the person (a permission dialog, a question, a
// plan to approve), or null.
const blockedOn = atom({ plugin: 'claudio', key: 'blocked' } as const, null)
const petTick = atom({ plugin: 'claudio', key: 'tick' } as const, 0)
// The tool running now, which picks the pet's pose (and the terminal sprite's prop).
const runningTool = atom({ plugin: 'claudio', key: 'tool' } as const, null)
// Tools ended so far, which picks what the pet plays between them.
const plays = atom({ plugin: 'claudio', key: 'plays' } as const, 0)
// The claudio skill with a signature (shipit sails) running this turn, shown between its tools.
const runningSkill = atom({ plugin: 'claudio', key: 'skill' } as const, null)
// The running Bash command's first line, which tells a commit or a test run from other commands.
const runningCommand = atom({ plugin: 'claudio', key: 'command' } as const, null)
// A pose held for a few seconds: greeting a new session, done after a turn, an error after a failed tool.
const flash = atom({ plugin: 'claudio', key: 'flash' } as const, null)
const compacting = atom({ plugin: 'claudio', key: 'compacting' } as const, false)
// Text in the prompt box on your turn.
const typing = atom({ plugin: 'claudio', key: 'typing' } as const, false)
// When the last turn ended: an hour of your turn after it, past the prompt cache's longest life, the pet sleeps.
const endedAt = atom({ plugin: 'claudio', key: 'endedAt' } as const, 0)
// Writes only a change, so a hook that fires on every keystroke redraws nothing.
const setTyping = async ($: EngineInterface, value: boolean) => {
  if ((await read($, typing)) !== value) await update($, typing, () => value)
}
const ASLEEP_MS = 3_600_000

const block = async ($: EngineInterface, tool: string) => {
  if ((await read($, blockedOn)) !== tool) await update($, blockedOn, () => tool)
}
// ponytail: cleared by tool name, so two parallel calls of one tool both blocked clear together
const unblock = async ($: EngineInterface, tool?: string) => {
  const held = await read($, blockedOn)
  if (held !== null && (tool === undefined || held === tool)) await update($, blockedOn, () => null)
}

// A flash ends after `ms`, unless another pose replaced it first.
// ponytail: the same pose flashed again inside the window ends with the first one's timer
const flashFor = async ($: EngineInterface, pose: Flash, ms: number) => {
  await update($, flash, () => pose)
  $.clock.after(ms, () => void update($, flash, f => (f === pose ? null : f)))
}

// Each pose's SVG, read from ./mascot once and cropped to the band; null when it can't be
// read, tried again on the next draw.
const mascots = new Map<Mascot, string>()
const mascotSource = async ($: EngineInterface, pose: Mascot) => {
  const held = mascots.get(pose)
  if (held !== undefined) return held
  const path = `${$.plugin.root}/hooks/mascot/${pose}.svg`
  const raw = await $.fs.read(path).catch((err: unknown) => String(err))
  // Svg takes at most 131072 characters; a bigger source would fail the whole band, not just the pet
  if (!/<svg\b/.test(raw.slice(0, 512)) || raw.length > 131_072) {
    $.ui.log(`claudio pet: ${path} not drawn (${raw.slice(0, 80)})`, { to: 'debug' })
    return null
  }
  const svg = mascotSvg(raw)
  mascots.set(pose, svg)
  return svg
}

// ponytail: the tick steps the terminal's text sprite; the desktop's Svg animates itself and never reads it
const startPet = async ($: EngineInterface) => {
  $.clock.every(500, () => void update($, petTick, n => n + 1))
  // a session that never finishes a turn sleeps an hour after it starts
  const now = await $.clock.now()
  await update($, endedAt, n => (n === 0 ? now : n))
  await flashFor($, 'greeting', 5_000)
}

export const register: Register = (on, options) => {
  const showUsage = options.usageBars === true
  const showPet = options.pet === true
  const sentDays = Number(options.sentDays ?? 1)
  const showBoard = options.workStatus !== false

  on('session.start', async ($, e, next) => {
    const ran = await next(e)
    // one mod failing to start must not keep the others from starting
    const failed = (
      await Promise.allSettled([
        startSlackDrafts($, sentDays),
        showBoard && startBoard($, e.isInteractive),
        (showUsage || showPet) && startUsageBars($),
        showPet && startPet($),
        nudgeVault($),
        retirePhonePage($),
        startUpdateCheck($, showPet),
        !showPet && nudgePet($),
      ])
    ).find(r => r.status === 'rejected')
    if (failed) throw failed.reason
    return ran
  })

  on('command.run', { command: 'slack-drafts' }, async $ => {
    const { shown, others } = draftsInScope(await refresh($), await read($, draftScope))
    const placed = await open($, true)
    const count = `${shown.length} draft${shown.length === 1 ? '' : 's'}`
    const more = others.length > 0 ? `; ${others.length} more for other Slack workspaces` : ''
    return { text: placed.isPlaced ? `${count} in the pane${more}` : `${count} in ~/Desktop/slack-drafts${more}; the pane isn't shown here: ${placed.reason}` }
  }).catch(() => ({ text: 'The drafts pane could not be opened from this session.' })) // never leave the command unanswered

  // The one unmatched tool.call hook the engine allows, for both mods. The pet:
  // the running tool (and a Bash call's command) picks its pose, a failed one flashes
  // an error, a question or a plan to approve blocks until
  // its call resolves, and any call clears a permission dialog's block on its
  // tool. Slack drafts: a draft written
  // by any tool (Write, Edit, a Bash heredoc) refreshes the list, and a new or
  // changed one opens the pane.
  on('tool.call', async ($, e, next) => {
    const isDraft = JSON.stringify(e).includes('slack-drafts')
    if (!showPet && !isDraft) return next(e)
    if (showPet && (e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode')) await block($, e.tool)
    if (showPet) {
      // before the tool, so the band's first draw of a Bash call already knows its command
      if (e.tool === 'Bash') await update($, runningCommand, () => e.command.split('\n')[0] ?? '')
      await update($, runningTool, () => e.tool)
    }
    // read before the tool runs, or the poll could see the new draft first and keep the pane shut
    const newest = isDraft ? ((await read($, drafts))[0]?.mtimeMs ?? 0) : 0
    let ran
    try {
      ran = await next(e)
      if (showPet && ran.isError === true && e.agentId === undefined) await flashFor($, 'error', 3_000)
    } finally {
      if (showPet) {
        await unblock($, e.tool)
        // ponytail: parallel calls hand the prop to whichever started last, and the first to end puts it down
        if ((await read($, runningTool)) === e.tool) {
          await update($, plays, n => n + 1)
          await update($, runningTool, () => null)
        }
      }
    }
    if (!isDraft) return ran
    const list = await refresh($)
    const fresh = list[0]
    if (fresh !== undefined && fresh.mtimeMs > newest) {
      // a draft this session wrote for another workspace still shows, with the rest of the others
      if (draftsInScope([fresh], await read($, draftScope)).others.length > 0) await update($, allDrafts, () => true)
      void open($, false)
    }
    return ran
  }).catch(($, e, next) => next(e)) // never block a tool call; next replays its result

  // On the phone (the mobile app, a Remote Control session), a draft shows as a card under the
  // Write that saved it, so it can be read in the session itself.
  on('ui.render', { component: 'ToolUse', props: { tool: 'Write' } }, async ($, e, next) => {
    const row = await next(e)
    if (e.surface !== 'mobile' || e.props.isErrored) return row
    const { file_path, content } = (e.props.input ?? {}) as { file_path?: unknown; content?: unknown }
    const dir = await dirOf($)
    const path = String(file_path ?? '')
    if (typeof content !== 'string' || !path.startsWith(`${dir}/`) || path.slice(dir.length + 1).includes('/') || !path.endsWith('.md')) return row
    const { Box, Text, Markdown } = $.ui.resolve(e)
    const { body, where } = splitDraft(content)
    return (
      <Box flexDirection="column" borderStyle="round" paddingX={1} gap={1}>
        {row}
        <Text dimColor>{`Slack draft for ${labelOf(path.split('/').pop() ?? '').who}`}</Text>
        {where !== '' && <Markdown text={where} dimColor />}
        <Markdown text={body} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link, Markdown } = $.ui.resolve(e)
    const list = await read($, drafts)
    const scope = await read($, draftScope)
    const showAll = await read($, allDrafts)
    const sendTo = await read($, slackSend)

    if (list.length === 0) {
      return <Text dimColor>No drafts yet. /write-slack-message saves them to ~/Desktop/slack-drafts.</Text>
    }

    // ponytail: three rows per draft (who and when, the message, the actions) so a
    // narrow pane never squeezes the date into a column beside the buttons
    const card = (d: Draft) => {
      const { who, when } = labelOf(d.name)
      const { body, where, attachments } = splitDraft(d.text)
      const to = sendTo === null ? null : sendOf(d.text, sendTo.channels)
      return (
        <Box key={`draft-${d.name}`} flexDirection="column" borderStyle="round" borderDimColor paddingX={1} gap={1}>
          <Box gap={2}>
            <Text bold wrap="truncate-end">{who}</Text>
            {when !== '' && <Text dimColor wrap="truncate-end">{when}</Text>}
          </Box>
          {where !== '' && <Markdown key={`where-${d.name}`} text={where} dimColor />}
          {attachments.length > 0 && (
            <Box gap={1} flexWrap="wrap">
              {attachments.map(p => (
                <Button key={`attach-${d.name}-${p}`} label={`\u{1F4CE} ${p.split('/').pop()}`} onPress={() => revealAttachment($, p)} />
              ))}
            </Box>
          )}
          <Box flexDirection="column" gap={1}>
            {mentionBlocks(body).map(b =>
              'md' in b ? (
                <Markdown text={b.md} />
              ) : (
                <Text>
                  {b.prefix}
                  {b.runs.map(r =>
                    r.kind === 'mention' ? (
                      <Text color="merged">{r.text}</Text>
                    ) : r.kind === 'code' ? (
                      <Text mono>{r.text}</Text>
                    ) : r.kind === 'link' ? (
                      <Link href={r.href ?? ''} label={r.text} />
                    ) : (
                      r.text
                    ),
                  )}
                </Text>
              ),
            )}
          </Box>
          <Box gap={1} flexWrap="wrap">
            {sendTo !== null && to !== null ? (
              <Button key={`send-${d.name}`} label={sendLabel(to)} variant="primary" onPress={() => postDraft($, d, sendTo.mcp, to)} />
            ) : (
              <Button key={`copy-${d.name}`} label="Copy for Slack" variant="primary" onPress={() => copyForSlack($, d)} />
            )}
            <Button key={`sent-${d.name}`} label="Sent" onPress={() => markSent($, d)} />
            {/* ponytail: a one-glyph label is the icon; Button has no icon prop */}
            <Button key={`del-${d.name}`} label={'\u{1F5D1}'} plain dimColor onPress={() => trash($, d)} />
          </Box>
        </Box>
      )
    }
    const named = (key: string) => (key === 'unsorted' ? 'No Slack workspace' : key)
    const { shown, others } = draftsInScope(list, scope)
    // A project that names a workspace sees its own drafts; one that names none sees every draft,
    // under a heading per workspace once there is more than one.
    const groups: [string | null, Draft[]][] = scope === 'unsorted' ? byWorkspace(list) : [[null, shown], ...(showAll ? byWorkspace(others) : [])]
    const headed = scope !== 'unsorted' || groups.length > 1
    return (
      <Box flexDirection="column" gap={1}>
        {scope !== 'unsorted' && shown.length === 0 && <Text dimColor>{`No drafts for ${scope}.`}</Text>}
        {groups.map(([key, ds]) => (
          <Box key={`group-${key ?? scope}`} flexDirection="column" gap={1}>
            {headed && key !== null && <Text bold dimColor>{named(key)}</Text>}
            {ds.map(card)}
          </Box>
        ))}
        {others.length > 0 && (
          <Button
            key="other-workspaces"
            label={showAll ? 'Hide other Slack workspaces' : `Show ${others.length} draft${others.length === 1 ? '' : 's'} for other Slack workspaces`}
            plain
            dimColor
            onPress={() => update($, allDrafts, v => !v)}
          />
        )}
      </Box>
    )
  })

  if (showBoard) {
    on('command.run', { command: 'work-status' }, async $ => {
      const placed = await $.ui.open({ id: BOARD, title: 'Work status', closeOnEscape: true, focus: true })
      void refreshBoard($).catch(() => undefined)
      // a command can't run another from its own hook (it would wait on itself): the setup starts
      // just after this one answers
      const setup = await needsSetup($).catch(() => false)
      if (setup) $.clock.after(1, () => void $.command.run({ command: 'work-status-setup', args: '' }).catch(() => undefined))
      if (!placed.isPlaced) return { text: `Work status isn't shown here: ${placed.reason}` }
      return { text: setup ? 'Work status is open; setting this project up' : 'Work status is open' }
    }).catch(() => ({ text: 'Work status could not be opened from this session.' }))

    on('ui.render', { component: 'Pane', requestId: BOARD }, async ($, e) => {
      const { Box, Text, Button, Link, Select } = $.ui.resolve(e)
      const snap = await read($, board)
      const rows = await read($, waiting)
      const shut = await read($, folded)
      const openTab = await read($, tab)
      const open = await read($, expanded)
      const recent = await read($, people)
      const unsent = await read($, drafts)
      await read($, picks)
      const askError = await read($, waitingError)
      const now = await $.clock.now()
      if (snap === null) return <Text color="inactive">Reading your tickets and PRs…</Text>

      const age = (since: number) => ageOf(since, now)
      // "updated 2h ago"; ageOf says '' for an unknown time and '0m' under a minute
      const updated = (since: number) => {
        const a = age(since)
        return a === '' ? '' : a === '0m' ? 'updated just now' : `updated ${a} ago`
      }
      const facts = (...parts: string[]) => parts.filter(Boolean).join(', ')
      const note = (text: string) => <Text color="inactive">{text}</Text>
      const failed = (...errors: (string | null)[]) =>
        errors.flatMap(error =>
          error === null
            ? []
            : [
                <Text key={`error-${error}`} color="error" wrap="wrap">
                  {error}
                </Text>,
              ],
        )
      // @names in purple, as the Slack drafts pane shows them
      const mentioned = (text: string) =>
        text.split(MENTION).map((t, k) =>
          k % 2 ? (
            <Text key={`at-${k}`} color="merged">
              {t}
            </Text>
          ) : (
            t
          ),
        )
      // a status in its color (the theme's own keys): blocked red, review purple, QA amber, in progress
      // blue, done green, the rest grey
      const statusColor = (status: string) =>
        /blocked/i.test(status) ? 'error' : /review/i.test(status) ? 'merged' : /qa/i.test(status) ? 'warning' : /done/i.test(status) ? 'success' : /progress/i.test(status) ? 'suggestion' : 'inactive'
      // Each row is one line: a caret, the key (a link to the ticket, PR or thread), the title, then its
      // status and age. Closed it's truncated (the key never wraps); the title opens it to the whole
      // text and its buttons.
      const row = (r: { id: string; label: string; href: string; title: string; status?: string; right: string; details: JSX.Element[] }) => {
        const isOpen = open.includes(r.id)
        return (
          <Box key={`row-${r.id}`} flexDirection="column">
            <Box gap={1} alignItems="flex-start">
              <Box flexGrow={1} flexShrink={1} minWidth={0} alignItems="flex-start" gap={1}>
                <Box flexShrink={0}>
                  <Text color="inactive">{isOpen ? '▾ ' : '▸ '}</Text>
                  {r.href !== '' ? <Link href={r.href} label={r.label} /> : <Text color="suggestion">{r.label}</Text>}
                </Box>
                <Box flexGrow={1} flexShrink={1} minWidth={0}>
                  <Button key={`toggle-${r.id}`} plain onPress={() => toggleOpen($, r.id)}>
                    <Text wrap={isOpen ? 'wrap' : 'truncate-end'} weight={isOpen ? 'medium' : 'regular'}>
                      {mentioned(r.title)}
                    </Text>
                  </Button>
                </Box>
              </Box>
              <Box flexShrink={0} gap={1}>
                {r.status !== undefined && (
                  <Text size="caption" weight="medium" color={statusColor(r.status)}>
                    {`● ${r.status}`}
                  </Text>
                )}
                {r.right !== '' && (
                  <Text size="caption" tabular color="inactive">
                    {r.right}
                  </Text>
                )}
              </Box>
            </Box>
            {isOpen && (
              <Box flexDirection="column" gap={0} paddingLeft={1} paddingBottom={1}>
                {r.details}
              </Box>
            )}
          </Box>
        )
      }
      const more = (text: string) => text.split('\n').slice(1).filter(l => l.trim() !== '')
      // a button runs its command line (`/name args`); only "Someone else…" fills the prompt, for the
      // name to be typed
      const run = (line: string) => {
        const [, command = '', args = ''] = /^\/(\S+)\s*([\s\S]*)$/.exec(line) ?? []
        void $.command.run({ command, args })
      }
      const fill = (text: string) => void $.prompt.fill({ text, mode: 'replace' })
      // an open row's one line: its facts and its own skill buttons (which carry the row's ticket or
      // PR into the command)
      const rowBar = (id: string, b: { meta?: string; commands?: [string, string][]; extra?: JSX.Element[] }) => (
        <Box key="bar" gap={1} flexWrap="wrap" alignItems="center">
          {b.meta !== undefined && b.meta !== '' && <Text color="inactive">{b.meta}</Text>}
          {(b.commands ?? []).map(([label, command]) => (
            <Button key={`act-${id}-${command}`} label={label} onPress={() => run(command)} />
          ))}
          {b.extra}
        </Box>
      )
      const prRow = (p: BoardPr) =>
        row({
          id: `pr-${p.url}`,
          label: prLabel(p),
          href: p.url,
          title: p.title,
          status: p.isDraft ? 'Draft' : 'Ready for review',
          right: age(p.updated),
          details: [rowBar(`pr-${p.url}`, { meta: facts(p.repo, updated(p.updated)), commands: [['🔁 Review cycle', `/review-cycle ${p.url}`]] })],
        })
      const issueRow = (i: BoardIssue, prs: BoardPr[] = []) =>
        row({
          id: `issue-${i.key}`,
          label: i.key,
          href: i.url,
          title: i.summary,
          status: i.status,
          right: age(i.updated),
          details: [
            rowBar(`issue-${i.key}`, {
              meta: facts(i.assignee ?? 'Unassigned', updated(i.updated)),
              commands: [['🚀 Ship it', `/shipit ${i.key}`], ...(/ready for qa/i.test(i.status) ? [['🧪 QA', `/qa ${i.key}`] as [string, string]] : [])],
            }),
            ...prs.map(p => (
              <Box key={`pr-${p.url}`} gap={1}>
                <Link href={p.url} label={prLabel(p)} />
                <Text wrap="wrap">{p.title}</Text>
              </Box>
            )),
          ],
        })

      const waitingDetails = (person: string, item: WaitingItem): JSX.Element[] =>
        item.reason === 'reply'
          ? [
              <Text key="whole" wrap="wrap">
                {mentioned(item.full)}
              </Text>,
              rowBar(`wait-${item.rowId}`, {
                extra: [
                  <Button key={`replied-${item.rowId}`} label="💬 They replied" onPress={() => run(repliedPrompt(person, item))} />,
                  <Button
                    key={`dismiss-${item.rowId}`}
                    label="✕ Dismiss"
                    plain
                    dimColor
                    onPress={() => markAnswered($, item.rowId ?? '').catch(err => void $.ui.toast(`Could not dismiss it: ${messageOf(err)}`))}
                  />,
                ],
              }),
            ]
          : [rowBar(`wait-${item.url}`, { meta: more(item.full).join(', '), commands: item.reason === 'review' ? [['🔁 Review cycle', `/review-cycle ${item.url}`]] : [] })]

      // A dropdown is an action menu: its unpicked option names the action, and a pick runs it, then
      // redraws so the dropdown names its action again.
      const picked = (text: string, act: (text: string) => void = run) => {
        act(text)
        void update($, picks, n => n + 1)
      }
      // a picker of the people you work with lately; a pick runs "<command> <name>", and
      // Someone else… puts the command in the prompt for the name to be typed
      const pickable = pickerPeople(
        snap,
        [...recent, ...unsent.flatMap(d => peopleOf(d.name, d.text).map(name => ({ name, at: d.mtimeMs, workspace: workspaceOf(d.text) })))],
        rows,
      )
      const personPicker = (key: string, label: string, command: string) => (
        <Select
          key={key}
          value=""
          options={[{ value: '', label }, ...pickable.map(name => ({ value: name, label: name })), { value: SOMEONE_ELSE, label: 'Someone else…' }]}
          onSelect={value => value !== '' && (value === SOMEONE_ELSE ? picked(`${command} `, fill) : picked(`${command} ${value}`))}
        />
      )

      const working = new Set(snap.inProgress.map(i => i.key))
      const loosePrs = snap.prs.filter(p => p.isDraft && (p.ticket === null || !working.has(p.ticket)))
      // what blocks you (a reply, a review, a blocking ticket) apart from what you handed off
      const groups = groupWaiting(snap, rows, now)
      const only = (keep: (reason: WaitingItem['reason']) => boolean) => groups.map(g => ({ ...g, items: g.items.filter(i => keep(i.reason)) })).filter(g => g.items.length > 0)
      const blockedGroups = only(reason => reason !== 'finish')
      const handedGroups = only(reason => reason === 'finish')
      const total = (gs: typeof groups) => gs.reduce((n, g) => n + g.items.length, 0)
      const waitingCount = total(blockedGroups)
      const inProgressCount = snap.inProgress.length + loosePrs.length
      const toDo = snap.toDo.slice(0, 15)

      // a heading folds what's under it; its caret sits where a row's does, so the levels line up
      const heading = (id: string, parts: JSX.Element[]) => (
        <Box>
          <Button key={`fold-${id}`} plain onPress={() => toggleFold($, id)}>
            {[
              <Text key="caret" color="inactive">
                {shut.includes(id) ? '▸ ' : '▾ '}
              </Text>,
              ...parts,
            ]}
          </Button>
        </Box>
      )
      // one list at a time, picked from tabs that carry the counts
      const tabs = [
        ['progress', '🔨 In progress', inProgressCount, 'Your tickets in progress, with their PRs.'],
        ['waiting', '🚧 Blocked', waitingCount, 'Slack asks waiting on a reply, PRs waiting on a review, and tickets another ticket blocks.'],
        ['handed', '🤝 Handed off', total(handedGroups), 'Tickets you reported that someone else is working on.'],
        ['todo', '📋 To do', snap.toDo.length, `Your next tickets, in ${snap.trackerName ?? 'the tracker'}'s order.`],
      ] as const
      const current = tabs.find(([id]) => id === openTab) ?? tabs[0]
      const section = (id: (typeof tabs)[number][0], body: () => JSX.Element) =>
        id === current[0] ? (
          <Box key={`section-${id}`} flexDirection="column">
            {body()}
          </Box>
        ) : null
      // a project with no tracker says so in its ticket tabs, muted: it's a choice, not a failure
      const noTracker =
        snap.trackerName === null && snap.trackerError === null
          ? note('No tracker set up.')
          : null
      // people, each with one line saying what they hold, folding to their rows (five, then Show all)
      const peopleList = (prefix: string, gs: typeof groups, empty: string | null, errors: (string | null)[]) => (
        <Box flexDirection="column" gap={0}>
          {failed(...errors)}
          {gs.map(g => {
            const id = `${prefix}:${g.person}`
            const all = open.includes(`more:${id}`)
            const shown = all ? g.items : g.items.slice(0, 5)
            return (
              <Box key={`${prefix}-${g.person}`} flexDirection="column">
                {heading(id, [
                  <Text key="who" weight="semibold">
                    {`${g.person} `}
                  </Text>,
                  <Text key="sum" size="caption" color="inactive">
                    {reasonSummary(g.items)}
                  </Text>,
                ])}
                {!shut.includes(id) && (
                  <Box flexDirection="column" paddingLeft={1} paddingBottom={1}>
                    {shown.map(item =>
                      row({
                        id: `wait-${item.rowId ?? (item.url || item.label)}`,
                        label: item.label,
                        href: item.url,
                        title: item.detail,
                        ...(item.status === undefined ? {} : { status: item.status }),
                        right: age(item.since),
                        details: waitingDetails(g.person, item),
                      }),
                    )}
                    {g.items.length > shown.length && (
                      <Button key={`more-${id}`} label={`Show all ${g.items.length}`} plain dimColor onPress={() => toggleOpen($, `more:${id}`)} />
                    )}
                  </Box>
                )}
              </Box>
            )
          })}
          {gs.length === 0 && empty !== null && errors.every(error => error === null) && note(empty)}
        </Box>
      )
      // only a web address opens; a path or a flag in the settings would hand `open` something else
      const boardUrl = snap.boardUrl !== null && /^https?:\/\//.test(snap.boardUrl) ? snap.boardUrl : null

      return (
        <Box flexDirection="column" gap={2}>
          <Box flexDirection="column" gap={1}>
            <Box justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
              <Text size="title" weight="semibold">
                🗂️ Work status
              </Text>
              <Box gap={1} alignItems="center" flexWrap="wrap">
                <Text size="caption" color="inactive">
                  {`Refreshed ${new Date(snap.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`}
                </Text>
                {boardUrl !== null && (
                  <Button key="open-board" label={`↗ Open ${snap.boardName ?? 'board'}`} onPress={() => $.process.run(['open', boardUrl])} />
                )}
                <Button key="refresh" label="↻ Refresh" plain dimColor onPress={() => Promise.all([refreshBoard($), scan($)]).catch(() => undefined)} />
              </Box>
            </Box>
            {!snap.configured && (
              <Box flexDirection="column" gap={1} borderStyle="round" borderColor="border-accent" paddingX={1}>
                <Text>
                  {snap.owners.length > 0
                    ? `This project isn't set up yet. For now this shows your PRs from ${snap.owners.join(', ')}; set it up to see its tickets and Slack asks.`
                    : "This project isn't set up yet. Set it up to choose whose PRs, tickets and Slack asks to show."}
                </Text>
                <Box>
                  <Button key="setup" label="⚙️ Set up this project" variant="primary" onPress={() => run('/work-status-setup')} />
                </Box>
              </Box>
            )}
            <Box gap={1} flexWrap="wrap" alignItems="center">
              {SESSION_COMMANDS.map(([label, command]) => (
                <Button key={`cmd-${command}`} label={label} onPress={() => run(command)} />
              ))}
            </Box>
            <Box gap={1} flexWrap="wrap" alignItems="center">
              {personPicker('review-who', '🔍 Review & promote', '/review-and-promote')}
              {personPicker('handle-who', '💬 Handle a Slack message', '/handle-slack')}
              {personPicker('assign-who', '📌 Assign next to', '/assign-next')}
              <Select
                key="triage"
                value=""
                options={[{ value: '', label: '🧭 Triage' }, ...TRIAGE_COMMANDS.map(([label, command]) => ({ value: command, label }))]}
                onSelect={value => value !== '' && picked(value)}
              />
            </Box>
          </Box>

          <Box flexDirection="column" gap={1}>
            <Text size="heading" weight="semibold">
              Current work
            </Text>
            <Box gap={1} flexWrap="wrap" alignItems="center">
              {tabs.map(([id, title, count]) => (
                <Button key={`tab-${id}`} {...(id === current[0] ? {} : { plain: true as const })} onPress={() => pickTab($, id)}>
                  {[
                    <Text key="title" weight={id === current[0] ? 'semibold' : 'regular'}>
                      {`${title} `}
                    </Text>,
                    <Text key="count" tabular color="inactive">
                      {String(count)}
                    </Text>,
                  ]}
                </Button>
              ))}
            </Box>
            <Text size="caption" color="inactive">
              {current[3]}
            </Text>
            {section('progress', () => (
              <Box flexDirection="column" gap={0}>
                {failed(snap.trackerError, snap.githubError)}
                {noTracker}
                {snap.inProgress.map(i =>
                  issueRow(
                    i,
                    snap.prs.filter(p => p.ticket === i.key),
                  ),
                )}
                {loosePrs.map(prRow)}
                {inProgressCount === 0 && noTracker === null && snap.trackerError === null && snap.githubError === null && note('Nothing in progress. Pick something from To do.')}
              </Box>
            ))}
            {section('waiting', () => peopleList('who', blockedGroups, 'Nothing blocked on anyone.', [snap.trackerError, snap.githubError, askError]))}
            {section('handed', () => (
              <Box flexDirection="column">
                {noTracker}
                {peopleList('handed', handedGroups, noTracker === null ? 'Nothing handed off.' : null, [snap.trackerError])}
              </Box>
            ))}
            {section('todo', () => (
              <Box flexDirection="column" gap={0}>
                {failed(snap.trackerError)}
                {noTracker}
                {toDo.map(i => issueRow(i))}
                {snap.toDo.length > toDo.length && note(`${snap.toDo.length - toDo.length} more in ${snap.trackerName ?? 'the tracker'}`)}
                {snap.toDo.length === 0 && noTracker === null && snap.trackerError === null && note('Nothing to do. Ask for the next ticket.')}
              </Box>
            ))}
          </Box>
        </Box>
      )
    })
  }

  // A permission dialog blocks until its call resolves (tool.call above clears
  // it); a turn that ends (an interrupt, a rejection) clears whatever is left.
  // ponytail: no event marks the moment a dialog is approved, so an approved
  // command still shows "Needs you" until it finishes
  if (showPet) {
    on('classic.PermissionRequest', async ($, e, next) => {
      const r = await next(e)
      // a settings hook that decided means no dialog is shown
      if (r.decision === undefined) await block($, e.tool_name)
      return r
    }).catch(($, e, next) => next(e))

    on('turn.complete', async ($, e, next) => {
      if (e.agentId === undefined) {
        await unblock($)
        if ((await read($, runningSkill)) !== null) await update($, runningSkill, () => null)
        // a draft typed ahead during the turn is still there
        await setTyping($, (await $.prompt.read().catch(() => ({ text: '' }))).text.trim() !== '')
        const now = await $.clock.now()
        await update($, endedAt, () => now)
        if (e.reason === 'answer') await flashFor($, 'done', 5_000)
      }
      return next(e)
    })

    // ponytail: the background precompute isn't the conversation being compacted
    on('session.compact', async ($, e, next) => {
      if (e.agentId !== undefined || e.trigger === 'precompute') return next(e)
      await update($, compacting, () => true)
      try {
        return await next(e)
      } finally {
        await update($, compacting, () => false)
      }
    }).catch(($, e, next) => next(e))

    on('prompt.edit', async ($, e, next) => {
      const box = await next(e)
      await setTyping($, box.text.trim() !== '')
      return box
    }).catch(($, e, next) => next(e))

    on('prompt.change', async ($, e, next) => {
      await setTyping($, e.text.trim() !== '')
      return next(e)
    }).catch(($, e, next) => next(e))

    // ponytail: a skill without a signature (or a helper one loads) leaves the running one's in place
    on('skill.prompt', async ($, e, next) => {
      if (signatureOf(e.skill) !== null) await update($, runningSkill, () => e.skill)
      return next(e)
    })
  }

  // ponytail: off unless usageBars or pet is on; another plugin's band may own that spot
  if (showUsage || showPet) {
    on('session.measure', async ($, e, next) => {
      await saveUsage($, e)
      return next(e)
    })
  }

  if (showUsage || showPet) {
    on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
      if (e.props.hasSurvey) return next(e)
      const snapped = await read($, snap)
      const s = showUsage ? snapped : null
      const mood = showPet ? moodOf((await read($, blockedOn)) !== null, e.props.isWorking) : null
      if (s === null && mood === null) return next(e)

      const els = $.ui.resolve(e)
      const { Box, Text } = els
      // checked by surface too: the test kit's terminal table carries an Svg the real terminal lacks
      const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : null
      const meter = (pct: number, color: string, alt: string) =>
        Svg ? (
          <Svg source={svgBar(pct, color)} alt={alt} width={BAR_PX} height={ROW_PX} />
        ) : (
          <Text color={color}>{bar(pct)}</Text>
        )

      const usage = (s: UsageSnap) => {
        const ctxPct = Math.round(s.context.percent ?? 0)
        const ctxTokens = s.context.tokens === undefined ? '—' : tokens(s.context.tokens)
        const used = Math.round(s.fiveHour?.percentUsed ?? 0)
        const ctxTone = tone(ctxPct, 40, 60, 85)
        const fiveTone = tone(used, 50, 75, 90)
        const alert = (c: string) => (c === GREEN ? undefined : c)
        const fiveDetail =
          s.fiveHour === null ? 'no reading yet' : `used · resets in ${timeLeft(s.fiveHour.resetsAt, s.now)}`

        // ponytail: columns, not rows, so labels and bars line up on any font
        return (
          <Box gap={2}>
            <Box flexDirection="column">
              <Text dimColor>Context</Text>
              <Text dimColor>5-hour limit</Text>
            </Box>
            <Box flexDirection="column">
              {meter(ctxPct, ctxTone, `context ${ctxPct}% used`)}
              {meter(used, fiveTone, `5-hour window ${used}% used`)}
            </Box>
            <Box flexDirection="column" alignItems="flex-end">
              <Text bold color={alert(ctxTone)}>
                {ctxPct}%
              </Text>
              <Text bold color={alert(fiveTone)}>
                {s.fiveHour === null ? '—' : `${used}%`}
              </Text>
            </Box>
            <Box flexDirection="column">
              <Text dimColor>
                used · {ctxTokens} of {tokens(s.context.window)}
              </Text>
              <Text dimColor>{fiveDetail}</Text>
            </Box>
          </Box>
        )
      }

      // The terminal's pet grows with the context and tires as the 5-hour window runs low; the desktop's changes pose.
      const ctxPct = Math.round(snapped?.context.percent ?? 0)
      const tool = mood === 'working' ? await read($, runningTool) : null
      const played = mood === 'working' && tool === null ? await read($, plays) : 0
      const skill = mood === 'working' && tool === null ? await read($, runningSkill) : null
      const newer = mood === 'waiting' ? await read($, outdated) : null
      const note = newer === null ? '' : updateNote(newer)
      const look = { ...lookOf(ctxPct, snapped?.fiveHour?.percentUsed ?? 0, tool, played, skill === null ? null : signatureOf(skill)), angry: note !== '' }
      // With the usage bars beside it, the pet needs 70 columns plus its longest line. On a narrow band
      // the long "Context N% full" caption and the update note give way first, then the pet.
      const fits = (...lines: string[]) => s === null || e.props.bodyColumns >= 70 + Math.max(0, ...lines.map(l => l.length))
      const fullCaption = mood === null ? '' : captionOf(mood, ctxPct)
      const caption = mood === null || fits(fullCaption) ? fullCaption : captionOf(mood, 0)
      const shownNote = fits(caption, note) ? note : ''
      const captionColor = mood === 'blocked' ? petColor(mood) : caption.includes('/compact') ? tone(ctxPct, 40, 60, 85) : undefined
      const petFits = mood !== null && fits(caption, shownNote)
      // read only on the terminal, so the desktop's band never redraws on the tick
      const tick = petFits && Svg === null ? await read($, petTick) : 0
      let pose: Mascot | null = null
      if (mood !== null && petFits && Svg !== null) {
        // read only what this mood shows, so a flash or a keystroke redraws only the bands it changes
        const [command, isCompacting, held, isTyping, ended] = await Promise.all([
          tool === 'Bash' ? read($, runningCommand) : null,
          read($, compacting),
          mood === 'blocked' ? null : read($, flash),
          mood === 'waiting' ? read($, typing) : false,
          mood === 'waiting' ? read($, endedAt) : 0,
        ])
        // the band redraws each minute with the usage snapshot, which is when sleep can begin
        const asleep = ended > 0 && snapped !== null && snapped.now - ended >= ASLEEP_MS
        pose = mascotOf({ mood, look, tool, command, compacting: isCompacting, typing: isTyping, flash: held, asleep })
      }
      // ponytail: a pose whose SVG can't be read draws the still text sprite instead of nothing
      const source = pose === null ? null : await mascotSource($, pose)

      return (
        <Box gap={2}>
          {s !== null && usage(s)}
          {petFits && (
            <Box key="pet" flexGrow={1} justifyContent="flex-end" alignItems="center" gap={1}>
              <Box flexDirection="column" alignItems="flex-end">
                <Text bold={captionColor !== undefined} color={captionColor} dimColor={captionColor === undefined}>
                  {caption}
                </Text>
                {shownNote !== '' && (
                  <Text bold color={petColor(mood, true)}>
                    {shownNote}
                  </Text>
                )}
              </Box>
              {Svg && source !== null ? (
                <Svg source={source} alt={`Claude mascot: ${/<title>([^<]*)<\/title>/.exec(source)?.[1] ?? pose}`} {...mascotPx} isInteractive />
              ) : (
                <Text color={petColor(mood, look.angry)}>{petFrame(mood, look, tick)}</Text>
              )}
            </Box>
          )}
        </Box>
      )
    })
  }
}
