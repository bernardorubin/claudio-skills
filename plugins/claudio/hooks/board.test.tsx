import { expect, mock, test } from 'claude-code/testing'

import type { BoardSnap } from '../types'
import { ageOf, byWorkspace, draftsInScope, groupWaiting, hostOf, mcpText, mergePeople, ownersFromRemotes, parseIssues, parsePrs, parseTrackerList, peopleOf, pickerPeople, placeOf, projectFor, waitingRowFromDraft, workspaceKey, workspaceOf } from './board'

const issue = (key: string, status: string, assignee: string | null, extra: object = {}) => ({
  key,
  self: `https://acme.atlassian.net/rest/api/3/issue/${key}`,
  fields: { summary: `${key} summary`, status: { name: status }, assignee: assignee === null ? null : { displayName: assignee }, updated: '2026-12-04T10:00:00.000-0600', ...extra },
})
const pr = (repo: string, number: number, title: string, isDraft = false) => ({
  number,
  title,
  url: `https://github.com/${repo}/pull/${number}`,
  isDraft,
  updatedAt: '2026-12-04T16:00:00Z',
  repository: { nameWithOwner: repo },
})

const emptySnap = (): BoardSnap => ({
  inProgress: [],
  toDo: [],
  blocked: [],
  handedOff: [],
  prs: [],
  trackerName: 'Jira',
  trackerError: null,
  githubError: null,
  boardUrl: null,
  boardName: null,
  slackWorkspace: null,
  people: [],
  configured: true,
  owners: [],
  at: 0,
})

test('reads Jira issues and GitHub PRs, and a Jira error is an error', async () => {
  const blocked = issue('ACME-2', 'Blocked', 'Ari', { issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'ACME-9' } }, { type: { inward: 'relates to' }, outwardIssue: { key: 'ACME-8' } }] })
  const [a, b] = parseIssues(JSON.stringify({ issues: [issue('ACME-1', 'In Progress', null), blocked] }))
  expect(a).toEqual({ key: 'ACME-1', summary: 'ACME-1 summary', status: 'In Progress', assignee: null, blockedBy: [], updated: Date.parse('2026-12-04T10:00:00.000-0600'), url: 'https://acme.atlassian.net/browse/ACME-1' })
  expect(b?.blockedBy).toEqual(['ACME-9'])
  const [p, q] = parsePrs(JSON.stringify([pr('acme/web', 12, 'ACME-1: Fix the thing'), pr('acme/api', 3, 'Tidy logs', true)]))
  expect(p).toMatchObject({ repo: 'acme/web', number: 12, ticket: 'ACME-1', isDraft: false })
  expect(q).toMatchObject({ ticket: null, isDraft: true })
  // jira-curl exits 0 on an HTTP error; the error body must not read as "no tickets"
  expect(() => parseIssues('{"errorMessages":["The value \'Blocked\' does not exist for the field \'status\'."]}')).toThrow("The value 'Blocked' does not exist")
})

test('a sent draft that tags someone or asks a question waits on a reply, and where it went', async () => {
  const tagged = '---\npost_in: [#team thread](https://x.slack.com/archives/C1/p1)\ntag: [Sam Lee](https://x.slack.com/team/U1), [Raj P](https://x.slack.com/team/U2)\n---\n@Sam @Raj can one of you check [the deploy](https://x.test)?\n\nWhy: ...'
  expect(waitingRowFromDraft('sam-1205-1143.md', tagged, 5)).toEqual({
    id: 'sam-1205-1143.md',
    who: 'Sam Lee, Raj P',
    what: '@Sam @Raj can one of you check the deploy?',
    text: '@Sam @Raj can one of you check the deploy?\n\nWhy: ...',
    where: '#team thread',
    whereUrl: 'https://x.slack.com/archives/C1/p1',
    since: 5,
  })
  expect(waitingRowFromDraft('ana-1204-1813.md', 'Is #1084 ready for prod?', 7)).toMatchObject({ who: 'Ana', where: '', whereUrl: '' })
  expect(waitingRowFromDraft('dana-1205-1000.md', 'Fixed and live on prod, thanks for the report.', 7)).toBeNull()
  // a question mark inside a link isn't a question
  expect(waitingRowFromDraft('dana-1205-1001.md', 'Fixed, see [the thread](https://x.slack.com/archives/C1/p1?thread_ts=1.2).', 7)).toBeNull()
  // no thread link: the row opens the first tagged person's profile
  const dm = '---\npost_in: group DM with Sam and Raj\ntag: [Sam Lee](https://x.slack.com/team/U1)\n---\n@Sam can you check?'
  expect(waitingRowFromDraft('sam-1.md', dm, 1)).toMatchObject({ where: 'group DM with Sam and Raj', whereUrl: 'https://x.slack.com/team/U1' })
  expect(['#eng thread on your deploy message', 'group DM with Sam and Raj', 'DM to Dana', ''].map(placeOf)).toEqual(['#eng', 'Group DM', 'DM', 'Slack'])
  expect(ownersFromRemotes('origin\tgit@github.com:acme-org/api.git (fetch)\nup\thttps://github.com/acme/web.git (push)\nx\tgit@gitlab.com:o/r.git')).toEqual(['acme-org', 'acme'])
})

test('groups what waits on whom, oldest first, and leaves in-progress PRs out', async () => {
  const snap: BoardSnap = {
    inProgress: parseIssues(JSON.stringify({ issues: [issue('ACME-1', 'In Progress', 'Ari')] })),
    toDo: [],
    blocked: parseIssues(JSON.stringify({ issues: [issue('ACME-2', 'Blocked', 'Ari')] })),
    handedOff: parseIssues(JSON.stringify({ issues: [issue('ACME-3', 'To Do', 'Ana')] })),
    prs: parsePrs(JSON.stringify([pr('acme/web', 12, 'ACME-1: Fix the thing'), pr('acme/api', 3, 'ACME-5: Add the field')])),
    trackerName: 'Jira',
    trackerError: null,
    githubError: null,
    boardUrl: null,
    boardName: null,
    slackWorkspace: null,
    people: [],
    configured: true,
    owners: [],
    at: 0,
  }
  const groups = groupWaiting(snap, [{ id: 'sam-1.md', who: 'Sam', what: 'check?', text: 'check?', where: '#team', whereUrl: 'https://x', since: 1 }])
  expect(groups.map(g => g.person)).toEqual(['Sam', 'Ana', 'Unknown blocker', 'Reviewers'])
  expect(groups.map(g => g.items[0]?.reason)).toEqual(['reply', 'finish', 'blocked', 'review'])
  expect(groups[0]?.items[0]).toMatchObject({ rowId: 'sam-1.md', label: '#team' })
  expect(groups[3]?.items.map(i => i.label)).toEqual(['api#3'])
  expect([ageOf(0, 10), ageOf(1, 30 * 60_000), ageOf(1, 5 * 3_600_000), ageOf(1, 3 * 86_400_000)]).toEqual(['', '30m', '5h', '3d'])
})

test('drops Slack asks older than 30 days, lists who the pickers offer, and picks the project by folder', async () => {
  const day = 86_400_000
  const rows = [
    { id: 'a.md', who: 'Sam', what: 'old ask?', text: 'old ask?', where: '', whereUrl: '', since: 1 * day },
    { id: 'b.md', who: 'Sam', what: 'new ask?', text: 'new ask?', where: '', whereUrl: '', since: 40 * day },
  ]
  expect(groupWaiting(null, rows, 41 * day)[0]?.items.map(i => i.rowId)).toEqual(['b.md'])
  expect(groupWaiting(null, rows)[0]?.items).toHaveLength(2)
  // only Slack asks age out: a PR still waiting on review after a month stays
  const oldPr = { ...emptySnap(), prs: parsePrs(JSON.stringify([{ ...pr('acme/api', 3, 'Tidy logs'), updatedAt: '2026-01-01T00:00:00Z' }])) }
  expect(groupWaiting(oldPr, [], Date.parse('2026-12-01T00:00:00Z')).map(g => g.person)).toEqual(['Reviewers'])
  expect(peopleOf('sam-1205-1143.md', '---\ntag: [Sam Lee](https://x/U1), [Jo Ann](https://x/U2)\n---\nhi')).toEqual(['Sam Lee', 'Jo Ann'])
  expect([peopleOf('ana-1204-1813.md', 'hi'), peopleOf('web-eng-1205-1150.md', 'hi')]).toEqual([['Ana'], []])
  // the picker keeps the project's workspace (and drafts with no Slack link), plus handed-off assignees and the project's list
  const snapFor = (slackWorkspace: string | null): BoardSnap => ({
    inProgress: [],
    toDo: [],
    blocked: [],
    handedOff: parseIssues(JSON.stringify({ issues: [issue('ACME-3', 'To Do', 'Ana')] })),
    prs: [],
    trackerName: 'Jira',
    trackerError: null,
    githubError: null,
    boardUrl: null,
    boardName: null,
    slackWorkspace,
    people: ['Maya'],
    configured: true,
    owners: [],
    at: 0,
  })
  const drafted = [
    { name: 'Sam Lee', at: 9, workspace: 'acme-grid.enterprise.slack.com' },
    { name: 'Kim', at: 8, workspace: 'other.slack.com' },
    { name: 'Dana', at: 7 },
  ]
  // strictly the project's workspace: Kim is another workspace's and Dana's has no workspace
  expect(pickerPeople(snapFor('acme-grid'), drafted, [])).toEqual(['Ana', 'Sam Lee', 'Maya'])
  expect(pickerPeople(snapFor(null), drafted, [])).toEqual(['Ana', 'Dana', 'Maya'])
  // an ask shows only in the project whose Slack workspace it went to; one with no Slack link shows everywhere
  // an ask's file is its workspace's: the host's first part, or unsorted with no Slack link
  expect([workspaceKey('acme-grid.enterprise.slack.com'), workspaceKey('acme-grid'), workspaceKey(undefined), workspaceKey(hostOf('https://x.test/p1'))]).toEqual(['acme-grid', 'acme-grid', 'unsorted', 'unsorted'])
  expect(hostOf('https://acme-grid.enterprise.slack.com/team/U1')).toBe('acme-grid.enterprise.slack.com')
  expect(workspaceOf('---\npost_in: [#eng](https://acme-grid.enterprise.slack.com/archives/C1/p1)\n---\nhi')).toBe('acme-grid.enterprise.slack.com')
  // the drafts pane: a project sees its workspace's drafts and those with no Slack link; one that names
  // no workspace sees all; groups keep the order of each one's newest draft
  const d = (name: string, host?: string) => ({ name, text: host === undefined ? 'no link' : `---\npost_in: [#x](https://${host}/archives/C1/p1)\n---\nhi` })
  const list = [d('a', 'other-co.slack.com'), d('b', 'acme-grid.enterprise.slack.com'), d('c'), d('e', 'other-co.slack.com')]
  const names = (ds: { name: string }[]) => ds.map(x => x.name)
  const scoped = draftsInScope(list, 'acme-grid')
  expect([names(scoped.shown), names(scoped.others)]).toEqual([['b', 'c'], ['a', 'e']])
  expect(names(draftsInScope(list, 'unsorted').shown)).toEqual(['a', 'b', 'c', 'e'])
  expect(byWorkspace(list).map(([key, ds]) => [key, names(ds)])).toEqual([['other-co', ['a', 'e']], ['acme-grid', ['b']], ['unsorted', ['c']]])
  expect(mergePeople([{ name: 'Sam', at: 1 }, { name: 'Ana', at: 2 }], [{ name: 'Sam Lee', at: 3 }, { name: 'Ana', at: 1 }])).toEqual([
    { name: 'Sam Lee', at: 3 },
    { name: 'Ana', at: 2 },
  ])
  const config = { projects: { '/u/apps/acme': { jiraInstance: 'acme', githubOwners: ['acme-org'] }, '/u/apps/client': { githubOwners: ['client-org'] } } }
  expect(projectFor(config, '/u/apps/acme/api')).toEqual({ jiraInstance: 'acme', githubOwners: ['acme-org'] })
  expect(projectFor(config, '/u/apps/client/site')?.jiraInstance).toBeUndefined()
  expect(projectFor(config, '/u/apps/acmeish')).toBeNull()
  expect(projectFor(config, '/u/elsewhere')).toBeNull()
})

const PANE = {
  component: 'Pane' as const,
  requestId: 'work-status',
  props: { title: 'Work status', isFocused: true, bodyColumns: 60, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 60 }, view: {} },
}
const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const SENT = '/Users/test/Desktop/slack-drafts/sent'
const ASK = '---\npost_in: [#eng thread](https://x.slack.com/archives/C1/p1)\ntag: [Sam Lee](https://x.slack.com/team/U1)\n---\n@Sam can you check the deploy?'

test('the pane lists work in progress, what waits on whom and what is next, and its buttons run their commands', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const files = new Map<string, string>([
    ['/Users/test/.config/claudio/work-status.json', JSON.stringify({ projects: { '/Users/test': { jiraInstance: 'acme', githubOwners: ['acme'], slackWorkspace: 'x', boardUrl: 'https://acme.atlassian.net/jira/board/1', boardName: 'Jira Web Board' } } })],
    [`${SENT}/sam-1205-1143.md`, ASK],
  ])
  const filled: string[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => (files.has(e.path) ? { value: files.get(e.path) ?? '' } : { deny: 'ENOENT' }))
  on('fs.write', ($, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', ($, e) => ({ value: e.path === SENT ? [{ name: 'sam-1205-1143.md', kind: 'file' as const, size: ASK.length, mtimeMs: Date.parse('2026-12-05T17:45:00Z'), isLink: false }] : [] }))
  const runs: string[][] = []
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    if (e.argv[0] === 'jira-curl') {
      const jql = decodeURIComponent(/jql=([^&]+)/.exec(e.argv[3] ?? '')?.[1] ?? '')
      const issues = jql.includes('"In Progress"')
        ? [issue('ACME-7100', 'Ready for Review', 'Ari')]
        : jql.includes('"To Do"')
          ? [issue('ACME-7110', 'To Do', 'Ari')]
          : jql.includes('reporter')
            ? [issue('ACME-7103', 'To Do', 'Ana')]
            : []
      return ok(JSON.stringify({ issues }))
    }
    if (e.argv[0] === 'gh') return ok(JSON.stringify([pr('acme/web', 668, 'ACME-7100: Count nights', true), pr('acme/api', 41, 'Keep the pet')]))
    return ok('')
  })
  on('prompt.fill', ($, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('command.run', ($, e) => {
    filled.push(e.args === '' ? `/${e.command}` : `/${e.command} ${e.args}`)
    return { text: '' }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/Users/test' }))
  const stored = new Map<string, unknown>()
  on('store.get', ($, e) => ({ value: e.key === 'workStatusFolded' || e.key === 'workStatusTab' ? undefined : true }))
  on('store.set', ($, e) => {
    stored.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  // the first fetch runs in the background; wait for it
  for (let i = 0; i < 500 && !runs.some(r => r[0] === 'gh'); i++) await Promise.resolve()
  for (let i = 0; i < 200; i++) await Promise.resolve()

  const ui0 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  const missing: string[] = []
  for (const text of ['🔨 In progress', '🚧 Blocked', '📋 To do', 'ACME-7100 summary']) {
    if ((await ui0.find({ type: 'Text', text })) === undefined) missing.push(text)
  }
  expect(missing).toEqual([])
  // the board opens on In progress; the other tabs' lists aren't drawn
  expect(await ui0.find({ type: 'Text', text: 'ACME-7110 summary' })).toBeUndefined()
  expect(await ui0.find({ type: 'Text', text: 'Sam Lee' })).toBeUndefined()
  // the header names the project's board, and a Triage pick fills the prompt
  expect((await ui0.find({ key: 'open-board' }))?.props.label).toBe('↗ Open Jira Web Board')
  await ui0.select({ key: 'triage', value: '/vercel-triage' })
  expect(filled).toEqual(['/vercel-triage'])
  // Handle a Slack message lists the people you messaged lately; a pick hands their name to /handle-slack
  const picker = await ui0.find({ key: 'handle-who' })
  expect((picker?.props.options as { value: string }[]).map(o => o.value)).toEqual(['', 'Sam Lee', 'Ana', '__someone_else__'])
  await ui0.select({ key: 'review-who', value: 'Ana' })
  expect(filled.pop()).toBe('/review-and-promote Ana')
  await ui0.select({ key: 'handle-who', value: 'Sam Lee' })
  expect(filled).toEqual(['/vercel-triage', '/handle-slack Sam Lee'])
  filled.length = 0
  await ui0.press({ key: 'tab-waiting' })
  await ui0.unmount()
  const blocked = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  for (const text of ['Sam Lee', 'Reviewers', '1 Slack reply', '@Sam can you check the deploy?']) {
    if ((await blocked.find({ type: 'Text', text })) === undefined) missing.push(text)
  }
  expect(missing).toEqual([])
  expect(await blocked.find({ type: 'Text', text: '@Sam' })).toBeDefined() // mentions drawn apart, in purple
  expect(await blocked.find({ type: 'Text', text: 'ACME-7100 summary' })).toBeUndefined()
  // a row's key is the link to its PR, ticket or thread
  expect((await blocked.findAll({ type: 'Link' })).map(l => String(l.props.label))).toContain('api#41')
  // a ticket you handed off waits under Handed off, not Blocked
  expect(await blocked.find({ type: 'Text', text: 'Ana' })).toBeUndefined()
  await blocked.press({ key: 'tab-handed' })
  await blocked.unmount()
  const handed = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  for (const text of ['Ana', '1 ticket to finish', '● To Do']) {
    if ((await handed.find({ type: 'Text', text })) === undefined) missing.push(text)
  }
  expect(missing).toEqual([])
  await handed.press({ key: 'tab-progress' })
  await handed.unmount()
  const progress = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await progress.press({ key: 'toggle-issue-ACME-7100' })
  await progress.unmount()
  // opening a ticket shows its PRs and links; the draft PR sits under its ticket
  const opened = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  const links = (await opened.findAll({ type: 'Link' })).map(l => String(l.props.label))
  expect(links).toContain('web#668')
  expect(links).toContain('ACME-7100') // the key opens the ticket
  // an open ticket carries its key into Ship it; the top row has a plain Ship it
  await opened.press({ key: 'act-issue-ACME-7100-/shipit ACME-7100' })
  expect(filled).toEqual(['/shipit ACME-7100'])
  expect(await opened.find({ key: 'cmd-/shipit' })).toBeDefined()
  filled.length = 0
  await opened.unmount()
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/seen.json') ?? '{}').seen).toEqual(['sam-1205-1143.md'])

  await ui.press({ key: 'cmd-/wrap-session' })
  expect(filled).toEqual(['/wrap-session'])
  expect(runs.some(r => r[0] === 'gh' && r.includes('--owner') && r.includes('acme'))).toBe(true)

  // Open board opens the project's board; a tab shows its list and is kept for the next session
  await ui.press({ key: 'open-board' })
  expect(runs).toContainEqual(['open', 'https://acme.atlassian.net/jira/board/1'])
  await ui.press({ key: 'tab-todo' })
  await ui.unmount()
  const todo = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await todo.find({ type: 'Text', text: 'ACME-7110 summary' })).toBeDefined()
  expect(stored.get('workStatusTab')).toBe('todo')
  await todo.press({ key: 'tab-waiting' })
  await todo.unmount()
  const ui2 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })

  // a row opens to its whole message and actions; They replied asks Claude to check Slack
  expect(await ui2.find({ key: 'replied-sam-1205-1143.md' })).toBeUndefined()
  await ui2.press({ key: 'toggle-wait-sam-1205-1143.md' })
  await ui2.unmount()
  const ui3 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await ui3.press({ key: 'replied-sam-1205-1143.md' })
  expect(filled[1]).toBe('/handle-slack Sam Lee: reply to my ask "@Sam can you check the deploy?" https://x.slack.com/archives/C1/p1 (work-status row sam-1205-1143.md)')
  await ui3.press({ key: 'dismiss-sam-1205-1143.md' })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/x.json') ?? '{}').rows).toEqual([])
  await ui3.unmount()
})

test('a project with no settings still gets the pane, from its git remotes, and offers setup', async ($, on) => {
  const clock = mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const filled: string[] = []
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', () => ({ deny: 'ENOENT' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: '/Users/test/client' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    if (e.argv[0] === 'git') return ok('origin\tgit@github.com:client-org/site.git (fetch)\n')
    if (e.argv[0] === 'gh') return ok('[]')
    return ok('')
  })
  on('prompt.fill', ($, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('command.run', ($, e) => {
    filled.push(e.args === '' ? `/${e.command}` : `/${e.command} ${e.args}`)
    return { text: '' }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  const store = new Map<string, unknown>()
  on('store.get', ($, e) => ({ value: store.get(e.key) }))
  on('store.set', ($, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/client' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test/client', surface: 'desktop', isInteractive: true })
  const ghRun = () => runs.find(r => r[0] === 'gh')
  for (let i = 0; i < 500 && ghRun() === undefined; i++) await Promise.resolve()
  expect(ghRun()).toEqual(expect.arrayContaining(['--owner', 'client-org']))
  for (let i = 0; i < 200; i++) await Promise.resolve()
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ key: 'setup' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'No tracker set up.' })).toBeDefined()
  await ui.press({ key: 'setup' })
  expect(filled).toEqual(['/work-status-setup'])
  await ui.unmount()
  // opening the pane in this unset folder starts its setup, once; the next open just opens it
  filled.length = 0
  const first = await $.command.run({ command: 'work-status', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await clock.advance(5)
  expect(first.text).toBe('Work status is open; setting this project up')
  expect(filled).toEqual(['/work-status-setup'])
  const again = await $.command.run({ command: 'work-status', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await clock.advance(5)
  expect(again.text).toBe('Work status is open')
  expect(filled).toEqual(['/work-status-setup'])
})

test('a tracker command prints a JSON array of tickets; nothing, keyless items or another shape is an error', async () => {
  const rows = parseTrackerList(
    JSON.stringify([
      { key: 'ACME-12', summary: 'Fix the cart', status: 'In Progress', assignee: 'Sam', url: 'https://t.example/ACME-12', updated: '2026-12-05T10:00:00Z', blockedBy: ['ACME-9'] },
      { key: 'ACME-13', summary: 'No assignee', status: 'To Do', url: 'https://t.example/ACME-13', updated: 5 },
      { summary: 'no key, dropped' },
    ]),
  )
  expect(rows).toEqual([
    { key: 'ACME-12', summary: 'Fix the cart', status: 'In Progress', assignee: 'Sam', blockedBy: ['ACME-9'], updated: Date.parse('2026-12-05T10:00:00Z'), url: 'https://t.example/ACME-12' },
    { key: 'ACME-13', summary: 'No assignee', status: 'To Do', assignee: null, blockedBy: [], updated: 5, url: 'https://t.example/ACME-13' },
  ])
  expect(() => parseTrackerList('')).toThrow('it printed nothing')
  expect(() => parseTrackerList('[{"id":"ACME-1"}]')).toThrow('none of its items has a "key"')
  expect(parseTrackerList('[]')).toEqual([])
  expect(() => parseTrackerList('{"issues":[]}')).toThrow('it printed no JSON array')
})

test('a project on another tracker reads each list through its command', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const config = { projects: { '/Users/test/client': { tracker: { name: 'Linear', command: '~/.config/claudio/work-status/client.sh' }, githubOwners: ['client-org'] } } }
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => (e.path.endsWith('/work-status.json') ? { value: JSON.stringify(config) } : { deny: 'ENOENT' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: '/Users/test/client' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    const command = e.argv[2] ?? ''
    if (e.argv[0] === '/bin/zsh' && command.endsWith(' inProgress'))
      return ok(JSON.stringify([{ key: 'ACME-12', summary: 'Fix the cart', status: 'In Progress', url: 'https://t.example/ACME-12', updated: '2026-12-05T10:00:00Z' }]))
    if (e.argv[0] === '/bin/zsh' && command.endsWith(' toDo')) return { value: { exitCode: 1, stdout: '', stderr: 'curl: (22) 401', isStdoutTruncated: false, isStderrTruncated: false } }
    if (e.argv[0] === 'gh') return ok('[]')
    return ok('[]')
  })
  on('prompt.fill', () => ({ isFilled: true }))
  on('command.run', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/client' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test/client', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 500 && !runs.some(r => r[0] === 'gh'); i++) await Promise.resolve()
  for (let i = 0; i < 200; i++) await Promise.resolve()
  // the list's name is the command's last argument
  expect(runs).toContainEqual(['/bin/zsh', '-c', '~/.config/claudio/work-status/client.sh inProgress'])
  expect(runs).toContainEqual(['/bin/zsh', '-c', '~/.config/claudio/work-status/client.sh handedOff'])
  // one list failing shows its error, named for the tracker, and the other lists still draw
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ type: 'Text', text: 'Linear: curl: (22) 401' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Fix the cart' })).toBeDefined()
  expect(await ui.find({ key: 'setup' })).toBeUndefined()
  await ui.unmount()
})

test('the Atlassian MCP answers like jira-curl, inside data and without self links', async () => {
  const answer = JSON.stringify({ data: { issues: [{ key: 'ACME-4', fields: { summary: 'Fix it', status: { name: 'Blocked' }, assignee: { displayName: 'Ari' }, updated: '2026-10-20T20:41-0500' } }], isLast: true } })
  expect(parseIssues(answer, 'https://acme.atlassian.net/')).toEqual([
    { key: 'ACME-4', summary: 'Fix it', status: 'Blocked', assignee: 'Ari', blockedBy: [], updated: Date.parse('2026-10-20T20:41-0500'), url: 'https://acme.atlassian.net/browse/ACME-4' },
  ])
  expect(mcpText({ content: [{ type: 'text', text: answer }], isError: false })).toBe(answer)
  const failed = { content: [{ type: 'text', text: JSON.stringify({ error: true, message: "JQL validation failed: The value 'Blocked' does not exist for the field 'status'." }) }], isError: true }
  expect(() => mcpText(failed)).toThrow("The value 'Blocked' does not exist")
  expect(() => mcpText({ content: [{ type: 'text', text: 'Unauthorized' }], isError: true })).toThrow('Unauthorized')
})

test('a project on Jira through the Atlassian MCP reads each list through the connector', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const config = { projects: { '/Users/test/client': { jiraMcp: { server: 'atlassian', site: 'https://acme.atlassian.net' }, githubOwners: ['client-org'] } } }
  const calls: { server: string; tool: string; args: Record<string, unknown> }[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => (e.path.endsWith('/work-status.json') ? { value: JSON.stringify(config) } : { deny: 'ENOENT' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: '/Users/test/client' }))
  on('mcp.connect', ($, e) => ({ value: e.server === 'atlassian' ? { isConnected: true as const, server: 'plugin:atlassian:atlassian' } : { isConnected: false as const, reason: 'unlisted' as const, message: `no server named ${e.server}` } }))
  on('mcp.call', ($, e) => {
    calls.push({ server: e.server, tool: e.tool, args: e.args })
    const jql = String(e.args.jql)
    // this site has no Blocked status: Jira rejects the Blocked list's JQL
    if (jql.includes('status = Blocked')) return { value: { content: [{ type: 'text', text: JSON.stringify({ error: true, message: "The value 'Blocked' does not exist for the field 'status'." }) }], isError: true } }
    const issues = jql.includes('"In Progress"')
      ? [
          { key: 'ACME-7', fields: { summary: 'Ship the cart', status: { name: 'In Progress' }, updated: '2026-12-05T10:00:00Z' } },
          { key: 'ACME-8', fields: { summary: 'Stuck one', status: { name: 'Blocked' }, updated: '2026-12-05T10:00:00Z' } },
        ]
      : []
    return { value: { content: [{ type: 'text', text: JSON.stringify({ data: { issues } }) }], isError: false } }
  })
  on('process.run', () => ok('[]'))
  on('prompt.fill', () => ({ isFilled: true }))
  on('command.run', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/client' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test/client', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 500 && calls.length < 4; i++) await Promise.resolve()
  for (let i = 0; i < 200; i++) await Promise.resolve()
  expect(calls).toHaveLength(4)
  // the call goes to the name connect answered
  expect(calls[0]).toMatchObject({ server: 'plugin:atlassian:atlassian', tool: 'searchJiraIssuesUsingJql', args: { cloudId: 'acme.atlassian.net', view: 'full' } })
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ type: 'Text', text: 'Ship the cart' })).toBeDefined()
  expect((await ui.findAll({ type: 'Link' })).map(l => String(l.props.href))).toContain('https://acme.atlassian.net/browse/ACME-7')
  // a blocked ticket leaves In progress, and a site with no Blocked status is no error
  expect(await ui.find({ type: 'Text', text: 'Stuck one' })).toBeUndefined()
  expect((await ui.findAll({ type: 'Text' })).some(t => String(t.props.children).startsWith('Atlassian MCP:'))).toBe(false)
  await ui.unmount()
})

test('no tracker is a choice, and a broken asks file shows on Blocked instead of being overwritten', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const files = new Map<string, string>([
    ['/Users/test/.config/claudio/work-status.json', JSON.stringify({ projects: { '/Users/test/client': { githubOwners: ['client-org'] } } })],
    ['/Users/test/.config/claudio/waiting-on.json', '{"rows": ['],
  ])
  const writes: string[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => (files.has(e.path) ? { value: files.get(e.path) ?? '' } : { deny: 'ENOENT' }))
  on('fs.write', ($, e) => {
    writes.push(e.path)
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [{ name: 'sam-1205-1143.md', kind: 'file' as const, size: 10, mtimeMs: 1, isLink: false }] }))
  on('session.cwd', () => ({ value: '/Users/test/client' }))
  on('process.run', () => ok('[]'))
  on('prompt.fill', () => ({ isFilled: true }))
  on('command.run', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', () => ({ value: 'waiting' }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/client' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test/client', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 700; i++) await Promise.resolve()
  expect(writes).not.toContain('/Users/test/.config/claudio/waiting-on.json')
  // the stored tab is Blocked: the file's error is there, in red, and no setup card
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect((await ui.find({ type: 'Text', text: "Slack asks: waiting-on.json doesn't parse" }))?.props.color).toBe('error')
  expect(await ui.find({ key: 'setup' })).toBeUndefined()
  await ui.press({ key: 'tab-progress' })
  await ui.unmount()
  const progress = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect((await progress.find({ type: 'Text', text: 'No tracker set up.' }))?.props.color).toBe('inactive')
  await progress.unmount()
})

test('no spillover: each project sees only its own Slack asks, people and PRs', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const config = {
    projects: {
      '/Users/test/alpha': { githubOwners: ['alpha-org'], slackWorkspace: 'alpha' },
      '/Users/test/beta': { githubOwners: ['beta-org'], slackWorkspace: 'beta' },
    },
  }
  const draft = (host: string, who: string, ask: string) => `---\npost_in: [#eng thread](https://${host}/archives/C1/p1)\ntag: [${who}](https://${host}/team/U1)\n---\n@${who} ${ask}?`
  const drafts: Record<string, string> = {
    'ari-1205-1000.md': draft('alpha.slack.com', 'Ari', 'can you check the alpha deploy'),
    'bo-1205-1001.md': draft('beta.enterprise.slack.com', 'Bo', 'can you check the beta deploy'),
    'cy-1205-1002.md': 'Cy, can you check the unlinked thing?',
  }
  const files = new Map<string, string>([['/Users/test/.config/claudio/work-status.json', JSON.stringify(config)]])
  for (const [name, md] of Object.entries(drafts)) files.set(`${SENT}/${name}`, md)
  let cwd = '/Users/test/alpha'
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => (files.has(e.path) ? { value: files.get(e.path) ?? '' } : { deny: 'ENOENT' }))
  on('fs.write', ($, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', ($, e) => ({ value: e.path === SENT ? Object.keys(drafts).map(name => ({ name, kind: 'file' as const, size: 10, mtimeMs: Date.parse('2026-12-05T10:00:00Z'), isLink: false })) : [] }))
  on('session.cwd', () => ({ value: cwd }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    if (e.argv[0] === 'git') return { value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }
    if (e.argv[0] === 'gh') return ok(JSON.stringify(e.argv.includes('alpha-org') ? [pr('alpha-org/web', 1, 'Alpha change')] : e.argv.includes('beta-org') ? [pr('beta-org/web', 2, 'Beta change')] : [pr('other/web', 3, 'Someone else entirely')]))
    return ok('')
  })
  on('prompt.fill', () => ({ isFilled: true }))
  on('command.run', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', ($, e) => ({ value: e.key === 'workStatusTab' ? 'waiting' : undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  const settle = async () => {
    for (let i = 0; i < 500 && !runs.some(r => r[0] === 'gh'); i++) await Promise.resolve()
    for (let i = 0; i < 300; i++) await Promise.resolve()
  }
  const ASKS = ['@Ari can you check the alpha deploy?', '@Bo can you check the beta deploy?', 'Cy, can you check the unlinked thing?']
  const texts = async () => {
    const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
    const shown: string[] = []
    for (const text of ASKS) if ((await ui.find({ type: 'Text', text })) !== undefined) shown.push(text)
    const links = (await ui.findAll({ type: 'Link' })).map(l => String(l.props.label))
    const pickers = ((await ui.find({ key: 'handle-who' }))?.props.options as { value: string }[]).map(o => o.value)
    await ui.unmount()
    return { all: shown.join(' | '), links, pickers }
  }

  await $.session.start({ cwd, surface: 'desktop', isInteractive: true })
  await settle()
  // each draft is filed under its own workspace; the unlinked one under unsorted
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/alpha.json') ?? '{}').rows.map((r: { id: string }) => r.id)).toEqual(['ari-1205-1000.md'])
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/beta.json') ?? '{}').rows.map((r: { id: string }) => r.id)).toEqual(['bo-1205-1001.md'])
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/unsorted.json') ?? '{}').rows.map((r: { id: string }) => r.id)).toEqual(['cy-1205-1002.md'])

  const alpha = await texts()
  expect(alpha.all).toContain('can you check the alpha deploy')
  expect(alpha.all).not.toContain('beta deploy')
  expect(alpha.all).not.toContain('unlinked thing')
  expect(alpha.pickers).toContain('Ari')
  expect(alpha.pickers).not.toContain('Bo')
  expect(alpha.pickers).not.toContain('Cy')
  expect(alpha.links).not.toContain('web#2')

  // the same session in the other project: only beta's
  cwd = '/Users/test/beta'
  runs.length = 0
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await ui.press({ key: 'refresh' })
  await ui.unmount()
  await settle()
  const beta = await texts()
  expect(beta.all).toContain('can you check the beta deploy')
  expect(beta.all).not.toContain('alpha deploy')
  expect(beta.pickers).toContain('Bo')
  expect(beta.pickers).not.toContain('Ari')
  expect(beta.links).toContain('web#2')
  expect(beta.links).not.toContain('web#1')

  // a folder with no settings and no git remote: no PRs from every repo, no other workspace's asks
  cwd = '/Users/test/elsewhere'
  runs.length = 0
  const ui2 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await ui2.press({ key: 'refresh' })
  await ui2.unmount()
  for (let i = 0; i < 300; i++) await Promise.resolve()
  expect(runs.some(r => r[0] === 'gh')).toBe(false)
  const elsewhere = await texts()
  expect(elsewhere.all).not.toContain('alpha deploy')
  expect(elsewhere.all).not.toContain('beta deploy')
  expect(elsewhere.links).not.toContain('web#3')
})

test('the 6.2 asks file is sorted into the per-workspace files once', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const old = { rows: [{ id: 'a.md', who: 'Ari', what: 'q?', text: 'q?', where: '#eng', whereUrl: 'https://alpha.slack.com/archives/C1/p1', since: Date.parse('2026-12-05T10:00:00Z') }, { id: 'c.md', who: 'Cy', what: 'q?', text: 'q?', where: '', whereUrl: '', since: Date.parse('2026-12-05T10:00:00Z') }], seen: ['a.md', 'c.md'], people: [{ name: 'Ari', at: 1, workspace: 'alpha.slack.com' }] }
  const files = new Map<string, string>([['/Users/test/.config/claudio/waiting-on.json', JSON.stringify(old)]])
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => (files.has(e.path) ? { value: files.get(e.path) ?? '' } : { deny: 'ENOENT' }))
  on('fs.write', ($, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', () => ({ deny: 'ENOENT' }))
  on('session.cwd', () => ({ value: '/Users/test/alpha' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    if (e.argv[0] === 'mv') files.delete('/Users/test/.config/claudio/waiting-on.json')
    return ok('[]')
  })
  on('prompt.fill', () => ({ isFilled: true }))
  on('command.run', () => ({ text: '' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/alpha' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  await $.session.start({ cwd: '/Users/test/alpha', surface: 'desktop', isInteractive: false })
  for (let i = 0; i < 400; i++) await Promise.resolve()
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/alpha.json') ?? '{}')).toMatchObject({ rows: [{ id: 'a.md' }], people: [{ name: 'Ari' }] })
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/unsorted.json') ?? '{}').rows.map((r: { id: string }) => r.id)).toEqual(['c.md'])
  expect(JSON.parse(files.get('/Users/test/.config/claudio/work-status/slack/seen.json') ?? '{}').seen).toEqual(['a.md', 'c.md'])
  expect(runs).toContainEqual(['mv', '/Users/test/.config/claudio/waiting-on.json', '/Users/test/.config/claudio/waiting-on.json.moved'])
})
