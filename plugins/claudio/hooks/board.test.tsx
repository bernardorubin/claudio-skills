import { expect, mock, test } from 'claude-code/testing'

import type { BoardSnap } from '../types'
import { ageOf, groupWaiting, parseIssues, parsePrs, projectFor, waitingRowFromDraft } from './board'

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
    where: '#team thread',
    whereUrl: 'https://x.slack.com/archives/C1/p1',
    since: 5,
  })
  expect(waitingRowFromDraft('jose-1204-1813.md', 'Is #1084 ready for prod?', 7)).toMatchObject({ who: 'Jose', where: '', whereUrl: '' })
  expect(waitingRowFromDraft('dana-1205-1000.md', 'Fixed and live on prod, thanks for the report.', 7)).toBeNull()
})

test('groups what waits on whom, oldest first, and leaves in-progress PRs out', async () => {
  const snap: BoardSnap = {
    inProgress: parseIssues(JSON.stringify({ issues: [issue('HPY-1', 'In Progress', 'Bernardo')] })),
    toDo: [],
    blocked: parseIssues(JSON.stringify({ issues: [issue('HPY-2', 'Blocked', 'Bernardo')] })),
    handedOff: parseIssues(JSON.stringify({ issues: [issue('HPY-3', 'To Do', 'Jose')] })),
    prs: parsePrs(JSON.stringify([pr('acme/web', 12, 'HPY-1: Fix the thing'), pr('acme/api', 3, 'HPY-5: Add the field')])),
    jiraError: null,
    githubError: null,
    boardUrl: null,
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
  const config = { jiraInstance: 'old', projects: { '/u/apps/happy': { jiraInstance: 'happy', githubOwners: ['happy-health'] }, '/u/apps/shopdevs': { githubOwners: ['MeyerCorporation'] } } }
  expect(projectFor(config, '/u/apps/happy/hpy-api')).toEqual({ jiraInstance: 'happy', githubOwners: ['happy-health'] })
  expect(projectFor(config, '/u/apps/shopdevs/meyer-dashboard').jiraInstance).toBeUndefined()
  expect(projectFor(config, '/u/apps/happyish').jiraInstance).toBe('old')
})

const PANE = {
  component: 'Pane' as const,
  requestId: 'board',
  props: { title: 'Board', isFocused: true, bodyColumns: 60, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 60 }, view: {} },
}
const ok = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
const SENT = '/Users/test/Desktop/slack-drafts/sent'
const ASK = '---\npost_in: [#team-software thread](https://x.slack.com/archives/C1/p1)\ntag: [Nick Conn](https://x.slack.com/team/U1)\n---\n@Nick can you rotate the backend keys?'

test('the board lists work in progress, what waits on whom and what is next, and its buttons fill the prompt', async ($, on) => {
  mock.clock(on, { now: Date.parse('2026-12-05T20:00:00Z') })
  const files = new Map<string, string>([
    ['/Users/test/.config/claudio/board.json', JSON.stringify({ projects: { '/Users/test': { jiraInstance: 'acme', githubOwners: ['acme'], boardUrl: 'https://acme.atlassian.net/jira/board/1' } } })],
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
  on('store.get', ($, e) => ({ value: e.key === 'boardFolded' ? undefined : true }))
  on('store.set', () => ({ value: undefined }))
  on('store.delete', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  // the first fetch runs in the background; flush it
  for (let i = 0; i < 50; i++) await Promise.resolve()

  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  for (const text of ['🔨 In progress', '⏳ Waiting on', '📋 To do', 'Nick Conn', 'Jose', 'Reviewers', '💬 Slack reply', '🛠️ to finish', 'HPY-7100 summary', 'HPY-7110 summary', '@Nick can you rotate the backend keys?']) {
    expect(await ui.find({ type: 'Text', text })).toBeDefined()
  }
  const links = (await ui.findAll({ type: 'Link' })).map(l => String(l.props.label))
  expect(links).toContain('web#668') // the draft PR sits under its ticket
  expect(links).toContain('api#41')
  expect(JSON.parse(files.get('/Users/test/.config/claudio/waiting-on.json') ?? '{}').seen).toEqual(['nick-1205-1143.md'])

  await ui.press({ key: 'cmd-/wrap-session' })
  expect(filled).toEqual(['/wrap-session'])
  expect(runs.some(r => r[0] === 'gh' && r.includes('--owner') && r.includes('acme'))).toBe(true)

  // Open board opens the project's board; a heading folds its section shut
  await ui.press({ key: 'open-board' })
  expect(runs).toContainEqual(['open', 'https://acme.atlassian.net/jira/board/1'])
  await ui.press({ key: 'fold-todo' })
  await ui.unmount()
  const folded = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await folded.find({ type: 'Text', text: 'HPY-7110 summary' })).toBeUndefined()
  expect(await folded.find({ type: 'Text', text: '📋 To do' })).toBeDefined()
  await folded.unmount()
  const ui2 = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })

  await ui2.press({ key: 'done-nick-1205-1143.md' })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  expect(JSON.parse(files.get('/Users/test/.config/claudio/waiting-on.json') ?? '{}').rows).toEqual([])
  await ui2.unmount()
})
