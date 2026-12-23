// The /work-status pane's pure parts: reading tracker and GitHub answers, turning a sent Slack draft
// into a "waiting on" row, and grouping what waits on whom. Its hooks live in register.tsx.

import type { BoardIssue, BoardPr, BoardSnap, RecentPerson, SlackSend, WaitingRow } from '../types'
import { labelOf, splitDraft } from './slack-html'

// A draft's header `key: value` lines, raw (post_in, tag); the drafts pane parses the same block.
const HEADER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
export const draftHeader = (md: string): Record<string, string> =>
  Object.fromEntries(
    (HEADER.exec(md)?.[1] ?? '').split(/\r?\n/).flatMap(line => {
      const kv = /^\s*([a-z_]+):\s*(.+?)\s*$/.exec(line)
      return kv ? [[kv[1] ?? '', kv[2] ?? '']] : []
    }),
  )

// Jira, through the user's jira-curl instance; currentUser() is whoever that instance signs in as.
export const JQL = {
  // a Jira without a Blocked status rejects any JQL naming it, so In progress drops blocked rows after the search
  inProgress: 'assignee = currentUser() AND statusCategory = "In Progress" ORDER BY updated DESC',
  toDo: 'assignee = currentUser() AND statusCategory = "To Do" ORDER BY Rank',
  blocked: 'assignee = currentUser() AND status = Blocked ORDER BY updated DESC',
  handedOff: 'reporter = currentUser() AND assignee != currentUser() AND assignee is not EMPTY AND statusCategory != Done AND updated >= -30d ORDER BY updated DESC',
} as const
export const JIRA_FIELDS = 'summary,status,assignee,issuelinks,updated'

type JiraIssue = {
  key: string
  self?: string
  fields: {
    summary?: string
    status?: { name?: string }
    assignee?: { displayName?: string } | null
    updated?: string
    issuelinks?: { type?: { inward?: string }; inwardIssue?: { key?: string } }[]
  }
}

// A Jira search answer, from jira-curl ({ issues }) or the Atlassian MCP ({ data: { issues } }, with no
// `self`, so `site` builds the links). jira-curl exits 0 on an HTTP error, so an answer without an
// issues list is the error itself.
export const parseIssues = (json: string, site?: string): BoardIssue[] => {
  const res = JSON.parse(json) as { issues?: JiraIssue[]; data?: { issues?: JiraIssue[] }; errorMessages?: string[] }
  const issues = res.issues ?? res.data?.issues
  if (!Array.isArray(issues)) throw new Error(res.errorMessages?.[0] ?? 'Jira answered without an issues list')
  return issues.map(i => ({
    key: i.key,
    summary: i.fields.summary ?? '',
    status: i.fields.status?.name ?? '',
    assignee: i.fields.assignee?.displayName ?? null,
    blockedBy: (i.fields.issuelinks ?? []).flatMap(l =>
      l.type?.inward === 'is blocked by' && l.inwardIssue?.key ? [l.inwardIssue.key] : [],
    ),
    updated: Date.parse(i.fields.updated ?? '') || 0,
    url: site !== undefined ? `${site.replace(/\/+$/, '')}/browse/${i.key}` : i.self !== undefined ? `${new URL(i.self).origin}/browse/${i.key}` : '',
  }))
}

// An MCP tool's answer as text; a call the server failed throws its message.
export const mcpText = (r: { content: readonly { type: string; text?: string }[]; isError: boolean }) => {
  const text = r.content.flatMap(c => (c.type === 'text' && c.text !== undefined ? [c.text] : [])).join('\n')
  if (!r.isError) return text
  const message = (() => {
    try {
      return (JSON.parse(text) as { message?: unknown }).message
    } catch {
      return undefined // not JSON: the text is the message
    }
  })()
  throw new Error(typeof message === 'string' ? message : text || 'the call failed')
}

export const TRACKER_LISTS = ['inProgress', 'toDo', 'blocked', 'handedOff'] as const

// What a tracker command prints for a list: a JSON array of
// { key, summary, status, assignee?, url, updated (ISO date or ms), blockedBy? }.
export const parseTrackerList = (stdout: string): BoardIssue[] => {
  if (stdout.trim() === '') throw new Error('it printed nothing (print [] for an empty list)')
  const raw: unknown = JSON.parse(stdout)
  if (!Array.isArray(raw)) throw new Error('it printed no JSON array')
  const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
  const rows = raw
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
  if (raw.length > 0 && rows.length === 0) throw new Error('none of its items has a "key"')
  return rows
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
const taggedIn = (header: Record<string, string>) => [...(header.tag ?? '').matchAll(LINK)].map(m => m[1] ?? '').filter(Boolean)
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// A sent draft that tags someone or asks a question becomes a row; anything else (a thank-you,
// an FYI) needs no reply and is skipped.
export const waitingRowFromDraft = (name: string, md: string, sentAt: number): WaitingRow | null => {
  const header = draftHeader(md)
  const { body } = splitDraft(md)
  const tagged = taggedIn(header)
  // a question mark in a link (?thread_ts=, ?jql=) isn't a question
  const prose = body.replace(LINK, '$1').replace(/https?:\/\/\S+/g, '')
  if (tagged.length === 0 && !prose.includes('?')) return null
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

// Where a Slack ask went, short enough to leave the message the room: "#eng", "DM", "Group DM".
export const placeOf = (where: string) =>
  /#[\w.-]+/.exec(where)?.[0] ?? (/group dm/i.test(where) ? 'Group DM' : /\bdm\b/i.test(where) ? 'DM' : 'Slack')

// GitHub owners named in `git remote -v` output, for a project with no settings yet.
export const ownersFromRemotes = (remotes: string) => [...new Set([...remotes.matchAll(/github\.com[:/]([^/\s]+)\//g)].map(m => m[1] ?? ''))].filter(Boolean)

// Older than this, a Slack ask is history, not something to nudge.
export const STALE_MS = 30 * 86_400_000

// A tracker other than Jira is a command the pane runs once per list, with the list's name as its
// last argument (inProgress, toDo, blocked, handedOff); /work-status-setup writes it.
export type BoardTracker = { name: string; command: string }
// Jira through the Atlassian plugin's MCP server: its name as /mcp lists it, and the site.
export type BoardJiraMcp = { server: string; site: string }
// jiraInstance wins over jiraMcp, and either over tracker, when several are set.
export type BoardProject = { jiraInstance?: string; jiraMcp?: BoardJiraMcp; tracker?: BoardTracker; githubOwners?: string[]; boardUrl?: string; boardName?: string; slackWorkspace?: string; slackSend?: SlackSend; people?: string[] }
// The project's settings: the longest folder in `projects` that holds `cwd`.
export const projectFor = (config: { projects?: Record<string, BoardProject> }, cwd: string): BoardProject | null => {
  const folder = Object.keys(config.projects ?? {})
    .filter(f => cwd === f || cwd.startsWith(f.endsWith('/') ? f : `${f}/`))
    .sort((a, b) => b.length - a.length)[0]
  return folder === undefined ? null : (config.projects?.[folder] ?? {})
}

export const prLabel = (p: { repo: string; number: number }) => `${p.repo.split('/').pop()}#${p.number}`

// What the person still has to do: answer on Slack, finish a ticket, review or merge a PR, or unblock one.
export type WaitingReason = 'reply' | 'finish' | 'review' | 'blocked'
// The people a draft is to: its tagged names, else the person its file is named for ("sam-1205-1143.md"
// is Sam). A channel draft ("web-eng-…") with no tags names nobody.
export const peopleOf = (name: string, md: string): string[] => {
  const tagged = taggedIn(draftHeader(md))
  if (tagged.length > 0) return tagged
  const who = labelOf(name).who
  return /^[a-z]+$/.test(who) ? [capital(who)] : []
}

// The Slack workspace a draft went to: the host of its first Slack link ("acme.enterprise.slack.com").
export const workspaceOf = (md: string) => {
  const h = draftHeader(md)
  const url = /\((https:\/\/[^)\s]*slack\.com[^)\s]*)\)/.exec(`${h.post_in ?? ''} ${h.tag ?? ''}`)?.[1]
  return url === undefined ? undefined : new URL(url).host
}

// The key of a Slack workspace's asks file: the first part of its host ("acme-grid" for
// acme-grid.enterprise.slack.com, or the setting `acme-grid`), and "unsorted" when nothing says
// which workspace (a draft with no Slack link, a project that names none).
export const workspaceKey = (host: string | null | undefined) => (host ?? '').split('.')[0]?.toLowerCase() || 'unsorted'
// The drafts a project's pane shows: its Slack workspace's and those that name none (no Slack link).
// Other workspaces' drafts wait in `others` until asked for. A project that names no workspace
// (`unsorted`) sees every draft.
export const draftsInScope = <D extends { text: string }>(list: readonly D[], scope: string) => {
  const mine = (d: D) => scope === 'unsorted' || [scope, 'unsorted'].includes(workspaceKey(workspaceOf(d.text)))
  return { shown: list.filter(mine), others: list.filter(d => !mine(d)) }
}
// Drafts by workspace key, in the order each group's newest draft appears.
export const byWorkspace = <D extends { text: string }>(list: readonly D[]): [string, D[]][] => {
  const groups = new Map<string, D[]>()
  for (const d of list) {
    const key = workspaceKey(workspaceOf(d.text))
    groups.set(key, [...(groups.get(key) ?? []), d])
  }
  return [...groups.entries()]
}
export const hostOf = (url: string) => (/^https:\/\/([^/]*slack\.com)\//.exec(url)?.[1] ?? undefined)

// Who the pane's person pickers offer, newest first: people from your drafts in this project's
// workspace, whoever holds a ticket you handed off, whoever you wait on in Slack, and the project's
// own list.
export const pickerPeople = (
  snap: BoardSnap,
  drafted: readonly RecentPerson[],
  rows: readonly WaitingRow[],
  max = 12,
): string[] => {
  // strictly this workspace's people: someone with no known workspace shows only where none is set
  const ws = workspaceKey(snap.slackWorkspace)
  const inWorkspace = drafted.filter(p => workspaceKey(p.workspace) === ws)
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

// One line for a person's group: "11 tickets to finish", "1 Slack reply, 2 tickets blocked".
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

// `detail` is one line for the closed row, `full` everything shown when it opens.
export type WaitingItem = { label: string; detail: string; full: string; url: string; since: number; reason: WaitingReason; rowId?: string; status?: string }
export type WaitingGroup = { person: string; items: WaitingItem[] }

// Everything that waits on someone else, by person, the group with the oldest item first.
// `now` drops Slack asks older than STALE_MS (0 keeps them); tickets and PRs stay until they move.
export const groupWaiting = (snap: BoardSnap | null, rows: readonly WaitingRow[], now = 0): WaitingGroup[] => {
  const groups = new Map<string, WaitingItem[]>()
  const add = (person: string, item: WaitingItem) => groups.set(person, [...(groups.get(person) ?? []), item])
  for (const r of rows) {
    if (now > 0 && r.since > 0 && now - r.since > STALE_MS) continue
    add(r.who, { label: placeOf(r.where), detail: r.what, full: r.text, url: r.whereUrl, since: r.since, reason: 'reply', rowId: r.id })
  }
  for (const i of snap?.handedOff ?? [])
    add(i.assignee ?? 'Unassigned', { label: i.key, detail: i.summary, full: i.summary, url: i.url, since: i.updated, reason: 'finish', status: i.status })
  for (const i of snap?.blocked ?? [])
    add(i.blockedBy.length > 0 ? i.blockedBy.join(', ') : 'Unknown blocker', { label: i.key, detail: i.summary, full: `${i.summary}\nBlocked by ${i.blockedBy.join(', ') || 'a ticket not linked'}`, url: i.url, since: i.updated, reason: 'blocked' })
  // a ready PR whose ticket isn't in progress waits on a review or a merge
  const working = new Set((snap?.inProgress ?? []).map(i => i.key))
  for (const p of snap?.prs ?? [])
    if (!p.isDraft && (p.ticket === null || !working.has(p.ticket)))
      add('Reviewers', { label: prLabel(p), detail: p.title, full: `${p.title}\n${p.repo}, ready for review`, url: p.url, since: p.updated, reason: 'review' })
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
