import { expect, mock, test } from 'claude-code/testing'

import type { BoardSnap } from '../types'
import { ageOf, groupWaiting, mergePeople, ownersFromRemotes, parseIssues, parsePrs, parseTrackerList, peopleOf, pickerPeople, placeOf, projectFor, waitingRowFromDraft, workspaceOf } from './board'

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

test('reads Jira issues and GitHub PRs', async () => {
  const blocked = issue('HPY-2', 'Blocked', 'Bernardo', { issuelinks: [{ type: { inward: 'is blocked by' }, inwardIssue: { key: 'HPY-9' } }, { type: { inward: 'relates to' }, outwardIssue: { key: 'HPY-8' } }] })
  const [a, b] = parseIssues(JSON.stringify({ issues: [issue('HPY-1', 'In Progress', null), blocked] }))
  expect(a).toEqual({ key: 'HPY-1', summary: 'HPY-1 summary', status: 'In Progress', assignee: null, blockedBy: [], updated: Date.parse('2026-12-04T10:00:00.000-0600'), url: 'https://acme.atlassian.net/browse/HPY-1' })
  expect(b?.blockedBy).toEqual(['HPY-9'])
  const [p, q] = parsePrs(JSON.stringify([pr('acme/web', 12, 'HPY-1: Fix the thing'), pr('acme/api', 3, 'Tidy logs', true)]))
  expect(p).toMatchObject({ repo: 'acme/web', number: 12, ticket: 'HPY-1', isDraft: false })
  expect(q).toMatchObject({ ticket: null, isDraft: true })
})

test('a sent draft that tags someone or asks a question waits on a reply', async () => {
  const tagged = '---\npost_in: [#team thread](https://x.slack.com/archives/C1/p1)\ntag: [Nick Conn](https://x.slack.com/team/U1), [Conrad R](https://x.slack.com/team/U2)\n---\n@Nick @Conrad can one of you rotate [the keys](https://x.test)?\n\nWhy: ...'
  expect(waitingRowFromDraft('nick-1205-1143.md', tagged, 5)).toEqual({
    id: 'nick-1205-1143.md',
    who: 'Nick Conn, Conrad R',
    what: '@Nick @Conrad can one of you rotate the keys?',
    text: '@Nick @Conrad can one of you rotate the keys?\n\nWhy: ...',
    where: '#team thread',
    whereUrl: 'https://x.slack.com/archives/C1/p1',
    since: 5,
  })
  expect(waitingRowFromDraft('jose-1204-1813.md', 'Is #1084 ready for prod?', 7)).toMatchObject({ who: 'Jose', where: '', whereUrl: '' })
  expect(waitingRowFromDraft('dana-1205-1000.md', 'Fixed and live on prod, thanks for the report.', 7)).toBeNull()
  // no thread link: the row opens the first tagged person's profile
  const dm = '---\npost_in: group DM with Nick and Conrad\ntag: [Nick Conn](https://x.slack.com/team/U1)\n---\n@Nick can you rotate?'
  expect(waitingRowFromDraft('nick-1.md', dm, 1)).toMatchObject({ where: 'group DM with Nick and Conrad', whereUrl: 'https://x.slack.com/team/U1' })
  expect(['#team-software thread on your rotation message', 'group DM with Nick and Conrad', 'DM to Dana', ''].map(placeOf)).toEqual(['#team-software', 'Group DM', 'DM', 'Slack'])
  expect(ownersFromRemotes('origin\tgit@github.com:happy-health/hpy-api.git (fetch)\nup\thttps://github.com/acme/web.git (push)\nx\tgit@gitlab.com:o/r.git')).toEqual(['happy-health', 'acme'])
})

test('groups what waits on whom, oldest first, and leaves in-progress PRs out', async () => {
  const snap: BoardSnap = {
    inProgress: parseIssues(JSON.stringify({ issues: [issue('HPY-1', 'In Progress', 'Bernardo')] })),
    toDo: [],
    blocked: parseIssues(JSON.stringify({ issues: [issue('HPY-2', 'Blocked', 'Bernardo')] })),
    handedOff: parseIssues(JSON.stringify({ issues: [issue('HPY-3', 'To Do', 'Jose')] })),
    prs: parsePrs(JSON.stringify([pr('acme/web', 12, 'HPY-1: Fix the thing'), pr('acme/api', 3, 'HPY-5: Add the field')])),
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
  const groups = groupWaiting(snap, [{ id: 'nick-1.md', who: 'Nick', what: 'rotate?', where: '#team', whereUrl: 'https://x', since: 1 }])
  expect(groups.map(g => g.person)).toEqual(['Nick', 'Jose', 'Unknown blocker', 'Reviewers'])
  expect(groups.map(g => g.items[0]?.reason)).toEqual(['reply', 'finish', 'blocked', 'review'])
  expect(groups[0]?.items[0]).toMatchObject({ rowId: 'nick-1.md', label: '#team' })
  expect(groups[3]?.items.map(i => i.label)).toEqual(['api#3'])
  expect([ageOf(0, 10), ageOf(1, 30 * 60_000), ageOf(1, 5 * 3_600_000), ageOf(1, 3 * 86_400_000)]).toEqual(['', '30m', '5h', '3d'])
})

test('drops waiting rows older than 30 days, and picks the project by folder', async () => {
  const day = 86_400_000
  const rows = [
    { id: 'a.md', who: 'Nick', what: 'old ask?', where: '', whereUrl: '', since: 1 * day },
    { id: 'b.md', who: 'Nick', what: 'new ask?', where: '', whereUrl: '', since: 40 * day },
  ]
  expect(groupWaiting(null, rows, 41 * day)[0]?.items.map(i => i.rowId)).toEqual(['b.md'])
  expect(groupWaiting(null, rows)[0]?.items).toHaveLength(2)
  expect(peopleOf('nick-1205-1143.md', '---\ntag: [Nick Conn](https://x/U1), [Jo Ann](https://x/U2)\n---\nhi')).toEqual(['Nick Conn', 'Jo Ann'])
  expect([peopleOf('jose-1204-1813.md', 'hi'), peopleOf('team-software-1205-1150.md', 'hi')]).toEqual([['Jose'], []])
  // the picker keeps the project's workspace (and drafts with no Slack link), plus Jira and the project's list
  const snapFor = (slackWorkspace: string | null): BoardSnap => ({
    inProgress: [],
    toDo: [],
    blocked: [],
    handedOff: parseIssues(JSON.stringify({ issues: [issue('HPY-3', 'To Do', 'Jose')] })),
    prs: [],
    trackerName: 'Jira',
    trackerError: null,
    githubError: null,
    boardUrl: null,
    boardName: null,
    slackWorkspace,
    people: ['Alexa'],
    configured: true,
    owners: [],
    at: 0,
  })
  const drafted = [
    { name: 'Nick Conn', at: 9, workspace: 'grid-happyring.enterprise.slack.com' },
    { name: 'Brandt', at: 8, workspace: 'meyer.slack.com' },
    { name: 'Dana', at: 7 },
  ]
  expect(pickerPeople(snapFor('grid-happyring'), drafted, [])).toEqual(['Jose', 'Nick Conn', 'Dana', 'Alexa']) // newest first; Brandt is another workspace
  expect(pickerPeople(snapFor(null), drafted, [])).toContain('Brandt')
  expect(workspaceOf('---\npost_in: [#eng](https://grid-happyring.enterprise.slack.com/archives/C1/p1)\n---\nhi')).toBe('grid-happyring.enterprise.slack.com')
  expect(mergePeople([{ name: 'Nick', at: 1 }, { name: 'Jose', at: 2 }], [{ name: 'Nick Conn', at: 3 }, { name: 'Jose', at: 1 }])).toEqual([
    { name: 'Nick Conn', at: 3 },
    { name: 'Jose', at: 2 },
  ])
  const config = { jiraInstance: 'old', projects: { '/u/apps/happy': { jiraInstance: 'happy', githubOwners: ['happy-health'] }, '/u/apps/shopdevs': { githubOwners: ['MeyerCorporation'] } } }
  expect(projectFor(config, '/u/apps/happy/hpy-api')).toEqual({ jiraInstance: 'happy', githubOwners: ['happy-health'] })
  expect(projectFor(config, '/u/apps/shopdevs/meyer-dashboard')?.jiraInstance).toBeUndefined()
  expect(projectFor(config, '/u/apps/happyish')?.jiraInstance).toBe('old')
  expect(projectFor({ projects: config.projects }, '/u/elsewhere')).toBeNull()
})

const PANE = {
  component: 'Pane' as const,
  requestId: 'work-status',
  props: { title: 'Work status', isFocused: true, bodyColumns: 60, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 60 }, view: {} },
}
const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const SENT = '/Users/test/Desktop/slack-drafts/sent'
const ASK = '---\npost_in: [#team-software thread](https://x.slack.com/archives/C1/p1)\ntag: [Nick Conn](https://x.slack.com/team/U1)\n---\n@Nick can you rotate the backend keys?'

test('the board lists work in progress, what waits on whom and what is next, and its buttons fill the prompt', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const files = new Map<string, string>([
    ['/Users/test/.config/claudio/work-status.json', JSON.stringify({ projects: { '/Users/test': { jiraInstance: 'acme', githubOwners: ['acme'], boardUrl: 'https://acme.atlassian.net/jira/board/1', boardName: 'Jira Web Board' } } })],
    [`${SENT}/nick-1205-1143.md`, ASK],
  ])
  const filled: string[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => ({ value: files.get(e.path) ?? '' }))
  on('fs.write', ($, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.list', ($, e) => ({ value: e.path === SENT ? [{ name: 'nick-1205-1143.md', kind: 'file' as const, size: ASK.length, mtimeMs: Date.parse('2026-12-05T17:45:00Z'), isLink: false }] : [] }))
  const runs: string[][] = []
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    if (e.argv[0] === 'jira-curl') {
      const jql = decodeURIComponent(/jql=([^&]+)/.exec(e.argv[3] ?? '')?.[1] ?? '')
      const issues = jql.includes('"In Progress"')
        ? [issue('HPY-7100', 'Ready for Review', 'Bernardo')]
        : jql.includes('"To Do"')
          ? [issue('HPY-7110', 'To Do', 'Bernardo')]
          : jql.includes('reporter')
            ? [issue('HPY-7103', 'To Do', 'Jose')]
            : []
      return ok(JSON.stringify({ issues }))
    }
    if (e.argv[0] === 'gh') return ok(JSON.stringify([pr('acme/web', 668, 'HPY-7100: Count nights', true), pr('acme/api', 41, 'Keep the pet')]))
    return ok('')
  })
  on('prompt.fill', ($, e) => {
    filled.push(e.text)
    return { isFilled: true }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: '/Users/test' }))
  const stored = new Map<string, unknown>()
  on('store.get', ($, e) => ({ value: e.key === 'boardFolded' || e.key === 'boardTab' ? undefined : true }))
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
  for (const text of ['🔨 In progress', '🚧 Blocked', '📋 To do', 'HPY-7100 summary']) {
    if ((await ui0.find({ type: 'Text', text })) === undefined) missing.push(text)
  }
  expect(missing).toEqual([])
  // the board opens on In progress; the other tabs' lists aren't drawn
  expect(await ui0.find({ type: 'Text', text: 'HPY-7110 summary' })).toBeUndefined()
  expect(await ui0.find({ type: 'Text', text: 'Nick Conn' })).toBeUndefined()
  // opening a ticket shows its PRs and links; the draft PR sits under its ticket
  expect((await ui0.find({ key: 'open-board' }))?.props.label).toBe('↗ Open Jira Web Board')
  await ui0.select({ key: 'triage', value: '/vercel-triage' })
  expect(filled).toEqual(['/vercel-triage'])
  // Handle a message lists the people you messaged lately; a pick hands their name to /handle-slack
  const picker = await ui0.find({ key: 'handle-who' })
  expect((picker?.props.options as { value: string }[]).map(o => o.value)).toEqual(['', 'Nick Conn', 'Jose', '__someone_else__'])
  await ui0.select({ key: 'review-who', value: 'Jose' })
  expect(filled.pop()).toBe('/review-and-promote Jose')
  await ui0.select({ key: 'handle-who', value: 'Nick Conn' })
  expect(filled).toEqual(['/vercel-triage', '/handle-slack Nick Conn'])
  filled.length = 0
  await ui0.press({ key: 'tab-waiting' })
  await ui0.unmount()
  const blocked = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  for (const text of ['Nick Conn', 'Reviewers', '1 Slack reply', '@Nick can you rotate the backend keys?']) {
    if ((await blocked.find({ type: 'Text', text })) === undefined) missing.push(text)
  }
  expect(missing).toEqual([])
  expect(await blocked.find({ type: 'Text', text: '@Nick' })).toBeDefined() // mentions drawn apart, in purple
  expect(await blocked.find({ type: 'Text', text: 'HPY-7100 summary' })).toBeUndefined()
  // a row's key is the link to its PR, ticket or thread
  expect((await blocked.findAll({ type: 'Link' })).map(l => String(l.props.label))).toContain('api#41')
  // a ticket you handed off waits under Handed off, not Blocked
  expect(await blocked.find({ type: 'Text', text: 'Jose' })).toBeUndefined()
  await blocked.press({ key: 'tab-handed' })
  await blocked.unmount()
  const handed = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  for (const text of ['Jose', '1 ticket to finish', '● To Do']) {
    if ((await handed.find({ type: 'Text', text })) === undefined) missing.push(text)
  }
  expect(missing).toEqual([])
  await handed.press({ key: 'tab-progress' })
  await handed.unmount()
  const progress = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await progress.press({ key: 'toggle-issue-HPY-7100' })
  await progress.unmount()
  const opened = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  const links = (await opened.findAll({ type: 'Link' })).map(l => String(l.props.label))
  expect(links).toContain('web#668')
  expect(links).toContain('HPY-7100') // the key opens the ticket
  // an open ticket carries its key into Ship it; the top row has Ship it for the current work
  await opened.press({ key: 'act-issue-HPY-7100-/shipit HPY-7100' })
  expect(filled).toEqual(['/shipit HPY-7100'])
  expect(await opened.find({ key: 'cmd-/shipit' })).toBeDefined()
  expect(filled).toEqual(['/shipit HPY-7100'])
  filled.length = 0
  await opened.unmount()
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(JSON.parse(files.get('/Users/test/.config/claudio/waiting-on.json') ?? '{}').seen).toEqual(['nick-1205-1143.md'])

  await ui.press({ key: 'cmd-/wrap-session' })
  expect(filled).toEqual(['/wrap-session'])
  expect(runs.some(r => r[0] === 'gh' && r.includes('--owner') && r.includes('acme'))).toBe(true)

  // Open board opens the project's board; a tab shows its list and is kept for the next session
  await ui.press({ key: 'open-board' })
  expect(runs).toContainEqual(['open', 'https://acme.atlassian.net/jira/board/1'])
  await ui.press({ key: 'tab-todo' })
  await ui.unmount()
  const todo = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await todo.find({ type: 'Text', text: 'HPY-7110 summary' })).toBeDefined()
  expect(stored.get('boardTab')).toBe('todo')
  await todo.press({ key: 'tab-waiting' })
  await todo.unmount()
  const ui2 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })

  // a row opens to its whole message and actions; They replied asks Claude to check Slack
  expect(await ui2.find({ key: 'replied-nick-1205-1143.md' })).toBeUndefined()
  await ui2.press({ key: 'toggle-wait-nick-1205-1143.md' })
  await ui2.unmount()
  const ui3 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await ui3.press({ key: 'replied-nick-1205-1143.md' })
  expect(filled[1]).toBe('/handle-slack Nick Conn: reply to my ask "@Nick can you rotate the backend keys?" https://x.slack.com/archives/C1/p1 (work-status row nick-1205-1143.md)')
  await ui3.press({ key: 'dismiss-nick-1205-1143.md' })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(JSON.parse(files.get('/Users/test/.config/claudio/waiting-on.json') ?? '{}').rows).toEqual([])
  await ui3.unmount()
})

test('a project with no settings still gets a board, from its git remotes, and offers setup', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const filled: string[] = []
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', () => ({ value: '' }))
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
  const ghRun = () => runs.find(r => r[0] === 'gh')
  for (let i = 0; i < 500 && ghRun() === undefined; i++) await Promise.resolve()
  expect(ghRun()).toEqual(expect.arrayContaining(['--owner', 'client-org']))
  for (let i = 0; i < 200; i++) await Promise.resolve()
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ key: 'setup' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'No tracker yet: set this project up to see its tickets.' })).toBeDefined()
  await ui.press({ key: 'setup' })
  expect(filled).toEqual(['/work-status-setup'])
  await ui.unmount()
})

test('a tracker command prints a JSON array of tickets; anything else is an error', async () => {
  const rows = parseTrackerList(
    JSON.stringify([
      { key: 'WEB-12', summary: 'Fix the cart', status: 'In Progress', assignee: 'Sam', url: 'https://t.example/WEB-12', updated: '2026-12-05T10:00:00Z', blockedBy: ['WEB-9'] },
      { key: 'WEB-13', summary: 'No assignee', status: 'To Do', url: 'https://t.example/WEB-13', updated: 5 },
      { summary: 'no key, dropped' },
    ]),
  )
  expect(rows).toEqual([
    { key: 'WEB-12', summary: 'Fix the cart', status: 'In Progress', assignee: 'Sam', blockedBy: ['WEB-9'], updated: Date.parse('2026-12-05T10:00:00Z'), url: 'https://t.example/WEB-12' },
    { key: 'WEB-13', summary: 'No assignee', status: 'To Do', assignee: null, blockedBy: [], updated: 5, url: 'https://t.example/WEB-13' },
  ])
  expect(parseTrackerList('')).toEqual([])
  expect(() => parseTrackerList('{"issues":[]}')).toThrow('it printed no JSON array')
})

test('a project on another tracker reads each list through its command', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const config = { projects: { '/Users/test/client': { tracker: { name: 'Linear', command: '~/.config/claudio/work-status/client.sh' }, githubOwners: ['client-org'] } } }
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('/board.json') ? JSON.stringify(config) : '' }))
  on('fs.write', () => ({ value: undefined }))
  on('fs.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: '/Users/test/client' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    const command = e.argv[2] ?? ''
    if (e.argv[0] === '/bin/zsh' && command.endsWith(' inProgress'))
      return ok(JSON.stringify([{ key: 'WEB-12', summary: 'Fix the cart', status: 'In Progress', url: 'https://t.example/WEB-12', updated: '2026-12-05T10:00:00Z' }]))
    if (e.argv[0] === '/bin/zsh' && command.endsWith(' toDo')) return { value: { exitCode: 1, stdout: '', stderr: 'curl: (22) 401', isStdoutTruncated: false, isStderrTruncated: false } }
    if (e.argv[0] === 'gh') return ok('[]')
    return ok('[]')
  })
  on('prompt.fill', () => ({ isFilled: true }))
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
  // settings from before the rename (board.json) still count; one list failing fails the tracker, named, while the rest still draws
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ type: 'Text', text: 'Linear: curl: (22) 401' })).toBeDefined()
  expect(await ui.find({ key: 'setup' })).toBeUndefined()
  await ui.unmount()
})
