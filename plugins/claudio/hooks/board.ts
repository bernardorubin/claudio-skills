// The /work-status pane's pure parts: reading tracker and GitHub answers, turning a sent Slack draft
// into a "waiting on" row, and grouping what waits on whom. Its hooks live in register.tsx.

import type { BoardIssue, BoardPr, BoardSnap, RecentPerson, WaitingRow } from '../types'
import { draftHeader, labelOf, splitDraft } from './slack-html'

// Jira, through the user's jira-curl instance; currentUser() is whoever that instance signs in as.
export const JQL = {
  inProgress: 'assignee = currentUser() AND statusCategory = "In Progress" AND status != Blocked ORDER BY updated DESC',
  toDo: 'assignee = currentUser() AND statusCategory = "To Do" ORDER BY Rank',
  blocked: 'assignee = currentUser() AND status = Blocked ORDER BY updated DESC',
  handedOff: 'reporter = currentUser() AND assignee != currentUser() AND assignee is not EMPTY AND statusCategory != Done AND updated >= -30d ORDER BY updated DESC',
} as const
export const JIRA_FIELDS = 'summary,status,assignee,issuelinks,updated'

type JiraIssue = {
  key: string
  self: string
  fields: {
    summary?: string
    status?: { name?: string }
    assignee?: { displayName?: string } | null
    updated?: string
    issuelinks?: { type?: { inward?: string }; inwardIssue?: { key?: string } }[]
  }
}

export const parseIssues = (json: string): BoardIssue[] =>
  ((JSON.parse(json) as { issues?: JiraIssue[] }).issues ?? []).map(i => ({
    key: i.key,
    summary: i.fields.summary ?? '',
    status: i.fields.status?.name ?? '',
    assignee: i.fields.assignee?.displayName ?? null,
    blockedBy: (i.fields.issuelinks ?? []).flatMap(l =>
      l.type?.inward === 'is blocked by' && l.inwardIssue?.key ? [l.inwardIssue.key] : [],
    ),
    updated: Date.parse(i.fields.updated ?? '') || 0,
    url: `${new URL(i.self).origin}/browse/${i.key}`,
  }))

export const TRACKER_LISTS = ['inProgress', 'toDo', 'blocked', 'handedOff'] as const

// What a tracker command prints for a list: a JSON array of
// { key, summary, status, assignee?, url, updated (ISO date or ms), blockedBy? }.
export const parseTrackerList = (stdout: string): BoardIssue[] => {
  const raw: unknown = JSON.parse(stdout.trim() === '' ? '[]' : stdout)
  if (!Array.isArray(raw)) throw new Error('it printed no JSON array')
  const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
  return raw
    .filter((i): i is Record<string, unknown> => typeof i === 'object' && i !== null)
    .map(i => ({
      key: text(i.key),
      summary: text(i.summary),
      status: text(i.status),
      assignee: text(i.assignee) || null,
      blockedBy: Array.isArray(i.blockedBy) ? i.blockedBy.map(text).filter(Boolean) : [],
      updated: typeof i.updated === 'number' ? i.updated : Date.parse(text(i.updated)) || 0,
      url: text(i.url),
    }))
    .filter(i => i.key !== '')
}

type GhPr = { number: number; title: string; url: string; isDraft: boolean; updatedAt: string; repository: { nameWithOwner: string } }

export const parsePrs = (json: string): BoardPr[] =>
  (JSON.parse(json) as GhPr[]).map(p => ({
    repo: p.repository.nameWithOwner,
    number: p.number,
    title: p.title,
    url: p.url,
    isDraft: p.isDraft,
    updated: Date.parse(p.updatedAt) || 0,
    ticket: /\b([A-Z][A-Z0-9]+-\d+)\b/.exec(p.title)?.[1] ?? null,
  }))

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// A sent draft that tags someone or asks a question becomes a row; anything else (a thank-you,
// an FYI) needs no reply and is skipped.
export const waitingRowFromDraft = (name: string, md: string, sentAt: number): WaitingRow | null => {
  const header = draftHeader(md)
  const { body } = splitDraft(md)
  const tagged = [...(header.tag ?? '').matchAll(LINK)].map(m => m[1] ?? '').filter(Boolean)
  if (tagged.length === 0 && !body.includes('?')) return null
  const where = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(header.post_in ?? '')
  // no thread link: the first tagged person's profile, where Message is one click
  const firstTag = /\]\(([^)\s]+)\)/.exec(header.tag ?? '')?.[1] ?? ''
  const first = body.split('\n').map(l => l.trim()).find(l => l !== '') ?? ''
  const what = first.replace(LINK, '$1')
  const text = body.trim().replace(LINK, '$1')
  return {
    id: name,
    who: tagged.length > 0 ? tagged.join(', ') : capital(labelOf(name).who),
    what: what.length > 100 ? `${what.slice(0, 99)}…` : what,
    text: text.length > 1200 ? `${text.slice(0, 1199)}…` : text,
    where: where?.[1] ?? header.post_in ?? '',
    whereUrl: where?.[2] ?? firstTag,
    since: sentAt,
  }
}

// Where a Slack ask went, short enough to leave the message the room: "#team-software", "DM", "Group DM".
export const placeOf = (where: string) =>
  /#[\w.-]+/.exec(where)?.[0] ?? (/group dm/i.test(where) ? 'Group DM' : /\bdm\b/i.test(where) ? 'DM' : 'Slack')

// GitHub owners named in `git remote -v` output, for a project with no board settings yet.
export const ownersFromRemotes = (remotes: string) => [...new Set([...remotes.matchAll(/github\.com[:/]([^/\s]+)\//g)].map(m => m[1] ?? ''))].filter(Boolean)

// Older than this, a waiting row is history, not something to nudge.
export const STALE_MS = 30 * 86_400_000

// The project's board settings: the longest folder in `projects` that holds `cwd`, else the
// file's top level (one project, as the first version wrote it).
// A tracker other than Jira is a command the board runs once per list, with the list's name as its
// last argument (inProgress, toDo, blocked, handedOff); /work-status-setup writes it.
export type BoardTracker = { name: string; command: string }
export type BoardProject = { jiraInstance?: string; tracker?: BoardTracker; githubOwners?: string[]; boardUrl?: string; boardName?: string; slackWorkspace?: string; people?: string[] }
export const projectFor = (config: { projects?: Record<string, BoardProject> } & BoardProject, cwd: string): BoardProject | null => {
  const folder = Object.keys(config.projects ?? {})
    .filter(f => cwd === f || cwd.startsWith(f.endsWith('/') ? f : `${f}/`))
    .sort((a, b) => b.length - a.length)[0]
  if (folder !== undefined) return config.projects?.[folder] ?? {}
  return config.jiraInstance !== undefined || config.githubOwners !== undefined ? config : null
}

// What the person still has to do: answer on Slack, finish a ticket, review or merge a PR, or unblock one.
export type WaitingReason = 'reply' | 'finish' | 'review' | 'blocked'
export const REASON_LABEL: Record<WaitingReason, string> = {
  reply: '💬 Slack reply',
  finish: '🛠️ to finish',
  review: '👀 review or merge',
  blocked: '⛔ blocking',
}
// `detail` is one line for the closed row, `full` everything shown when it opens.
// The people a draft is to: its tagged names, else the person its file is named for ("nick-1205-1143.md"
// is Nick). A channel draft ("team-software-…") with no tags names nobody.
export const peopleOf = (name: string, md: string): string[] => {
  const tagged = [...(draftHeader(md).tag ?? '').matchAll(LINK)].map(m => m[1] ?? '').filter(Boolean)
  if (tagged.length > 0) return tagged
  const who = labelOf(name).who
  return /^[a-z]+$/.test(who) ? [capital(who)] : []
}

// The Slack workspace a draft went to: the host of its first Slack link ("grid-happyring.enterprise.slack.com").
export const workspaceOf = (md: string) => {
  const h = draftHeader(md)
  const url = /\((https:\/\/[^)\s]*slack\.com[^)\s]*)\)/.exec(`${h.post_in ?? ''} ${h.tag ?? ''}`)?.[1]
  return url === undefined ? undefined : new URL(url).host
}

// Who the board's person pickers offer, newest first: people from your drafts in this project's
// workspace (all of them when it names none; a draft with no Slack link counts for every project),
// whoever holds a ticket you handed off, whoever you wait on in Slack, and the project's own list.
export const pickerPeople = (
  snap: BoardSnap,
  drafted: readonly RecentPerson[],
  rows: readonly WaitingRow[],
  max = 12,
): string[] => {
  const ws = snap.slackWorkspace
  const inWorkspace = drafted.filter(p => ws === null || p.workspace === undefined || p.workspace.includes(ws))
  return mergePeople(
    [
      ...inWorkspace,
      ...snap.handedOff.flatMap(i => (i.assignee === null ? [] : [{ name: i.assignee, at: i.updated }])),
      ...rows.flatMap(r => r.who.split(', ').map(name => ({ name, at: r.since }))),
      ...snap.people.map(name => ({ name, at: 0 })),
    ],
    [],
    max,
  ).map(p => p.name)
}

// Merges newly seen people into the list: one entry per name (first names fold into the full name
// they start), newest first, at most `max`.
export const mergePeople = (list: readonly RecentPerson[], seen: readonly RecentPerson[], max = 30): RecentPerson[] => {
  const byName = new Map<string, RecentPerson>()
  for (const p of [...list, ...seen]) {
    const held = byName.get(p.name)
    if (held === undefined || p.at > held.at) byName.set(p.name, { ...p, workspace: p.workspace ?? held?.workspace })
  }
  const all = [...byName.values()]
  return all
    .filter(p => p.name.includes(' ') || !all.some(o => o.name !== p.name && o.name.startsWith(`${p.name} `)))
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
}

// One line for a person's group: "11 tickets to finish", "1 Slack reply, 2 PRs to review".
const REASON_NOUN: Record<WaitingReason, [string, string]> = {
  reply: ['Slack reply', 'Slack replies'],
  finish: ['ticket to finish', 'tickets to finish'],
  review: ['PR to review or merge', 'PRs to review or merge'],
  blocked: ['ticket blocked', 'tickets blocked'],
}
export const reasonSummary = (items: readonly { reason: WaitingReason }[]) =>
  (Object.keys(REASON_NOUN) as WaitingReason[])
    .map(r => [r, items.filter(i => i.reason === r).length] as const)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${n} ${REASON_NOUN[r][n === 1 ? 0 : 1]}`)
    .join(', ')

export type WaitingItem = { label: string; detail: string; full: string; url: string; since: number; reason: WaitingReason; rowId?: string; status?: string }
export type WaitingGroup = { person: string; items: WaitingItem[] }

// Everything that waits on someone else, by person, the group with the oldest item first.
// `now` drops rows older than STALE_MS; 0 keeps everything.
export const groupWaiting = (snap: BoardSnap | null, rows: readonly WaitingRow[], now = 0): WaitingGroup[] => {
  const groups = new Map<string, WaitingItem[]>()
  const add = (person: string, item: WaitingItem) => {
    if (now > 0 && item.since > 0 && now - item.since > STALE_MS) return
    groups.set(person, [...(groups.get(person) ?? []), item])
  }
  for (const r of rows) add(r.who, { label: placeOf(r.where), detail: r.what, full: r.text ?? r.what, url: r.whereUrl, since: r.since, reason: 'reply', rowId: r.id })
  for (const i of snap?.handedOff ?? [])
    add(i.assignee ?? 'Unassigned', { label: i.key, detail: i.summary, full: i.summary, url: i.url, since: i.updated, reason: 'finish', status: i.status })
  for (const i of snap?.blocked ?? [])
    add(i.blockedBy.length > 0 ? i.blockedBy.join(', ') : 'Unknown blocker', { label: i.key, detail: i.summary, full: `${i.summary}\nBlocked by ${i.blockedBy.join(', ') || 'a ticket not linked'}`, url: i.url, since: i.updated, reason: 'blocked' })
  // a ready PR whose ticket isn't in progress waits on a review or a merge
  const working = new Set((snap?.inProgress ?? []).map(i => i.key))
  for (const p of snap?.prs ?? [])
    if (!p.isDraft && (p.ticket === null || !working.has(p.ticket)))
      add('Reviewers', { label: `${p.repo.split('/').pop()}#${p.number}`, detail: p.title, full: `${p.title}\n${p.repo}, ready for review`, url: p.url, since: p.updated, reason: 'review' })
  const oldest = (items: WaitingItem[]) => Math.min(...items.map(i => i.since || Infinity))
  return [...groups].map(([person, items]) => ({ person, items: [...items].sort((a, b) => a.since - b.since) })).sort((a, b) => oldest(a.items) - oldest(b.items))
}

// What "They replied" puts in the prompt: /handle-slack reads the reply, acts on it and clears the row.
export const repliedPrompt = (who: string, item: WaitingItem) =>
  `/handle-slack ${who}: reply to my ask "${item.detail}"${item.url === '' ? '' : ` ${item.url}`} (work-status row ${item.rowId ?? ''})`

export const ageOf = (since: number, now: number) => {
  const m = Math.max(0, Math.round((now - since) / 60_000))
  return since <= 0 ? '' : m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`
}
