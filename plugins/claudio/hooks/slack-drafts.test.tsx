import type { On } from 'claude-code'
import type { TestBody } from 'claude-code/testing'
import { expect, mock, test } from 'claude-code/testing'

import { clipboardScript } from './slack-html'

const DIR = '/Users/test/Desktop/slack-drafts'
const DRAFT = 'Both are on staging.\n\n[HPY-1](https://example.com/HPY-1) is fixed, `pay_today` is `true`.'
const PANE = {
  component: 'Pane' as const,
  requestId: 'slack-drafts',
  props: { title: 'Slack drafts', isFocused: true, bodyColumns: 48, placement: 'dock' as const, scroll: { offset: 0, bodyRows: 40 }, view: {} },
}

const ok = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

test('draws each draft as who and when, the message, then its actions', async ($, on) => {
  // a fake drafts folder beneath the mod
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', () => ({ value: [{ name: 'dmytro-1008-1320.md', kind: 'file' as const, size: DRAFT.length, mtimeMs: 1, isLink: false }] }))
  on('fs.read', ($, e) => ({ value: e.path === `${DIR}/dmytro-1008-1320.md` ? DRAFT : '' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', ($, e) => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'claudio', surface, ...PANE })
    expect(await ui.find({ type: 'Text', text: 'dmytro' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Oct 8, 13:20' })).toBeDefined()
    expect(await ui.find({ key: 'copy-dmytro-1008-1320.md' })).toBeDefined()
    expect(await ui.find({ key: 'del-dmytro-1008-1320.md' })).toBeDefined()
    await ui.unmount()
  }
})

test('shows where to post above the message and copies the message alone', async ($, on) => {
  const NAME = 'nick-1014-1530.md'
  const RAW = '---\npost_in: [#eng thread](https://x.test/p1)\ntag: [Nick](https://x.test/team/U1)\n---\n@Nick fixed it'
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', () => ({ value: [{ name: NAME, kind: 'file' as const, size: RAW.length, mtimeMs: 1, isLink: false }] }))
  on('fs.read', () => ({ value: RAW }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'claudio', surface, ...PANE })
    expect(await ui.find({ key: `where-${NAME}` })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '@Nick' })).toBeDefined()
    await ui.press({ key: `copy-${NAME}` })
    await ui.unmount()
  }
  // the board mod runs its own commands too; the copy is the first osascript
  const script = runs.find(r => r[0] === 'osascript')?.join(' ') ?? ''
  expect(script).toContain('@Nick fixed it')
  expect(script).not.toContain('post_in')
  // the pane's mention highlight is display-only: the copy stays exactly the draft
  expect(script).toBe(`osascript -e ${clipboardScript('@Nick fixed it')}`)
})

test('drops a draft deleted from another session on the next poll', async ($, on) => {
  const clock = mock.clock(on)
  let files = [{ name: 'dmytro-1008-1320.md', kind: 'file' as const, size: DRAFT.length, mtimeMs: 1, isLink: false }]
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', () => ({ value: files }))
  on('fs.read', () => ({ value: DRAFT }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  const before = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await before.find({ key: 'del-dmytro-1008-1320.md' })).toBeDefined()
  await before.unmount()

  files = []
  await clock.advance(3_000)
  const after = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await after.find({ key: 'del-dmytro-1008-1320.md' })).toBeUndefined()
  expect(await after.find({ type: 'Text', text: 'No drafts yet' })).toBeDefined()
  await after.unmount()
})

test("shows the project's Slack workspace and drafts with none; other workspaces wait behind a button", async ($, on) => {
  const head = (host: string) => `---\npost_in: [#eng](https://${host}/archives/C1/p1)\n---\n`
  const files: Record<string, string> = {
    'nick-1214-1000.md': `${head('acme-grid.enterprise.slack.com')}Merged it.`,
    'brandt-1214-0900.md': `${head('other-co.slack.com')}Release is out.`,
    'sam-1214-0800.md': 'No link in this one.',
  }
  const CONFIG = JSON.stringify({ projects: { '/Users/test/apps/acme': { slackWorkspace: 'acme-grid' } } })
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({
    value: e.path === DIR ? Object.keys(files).map((name, i) => ({ name, kind: 'file' as const, size: 1, mtimeMs: 10 - i, isLink: false })) : [],
  }))
  on('fs.read', ($, e) => (e.path.endsWith('/work-status.json') ? { value: CONFIG } : e.path.startsWith(`${DIR}/`) ? { value: files[e.path.slice(DIR.length + 1)] ?? '' } : { deny: 'ENOENT' }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/apps/acme/web' }))
  on('session.cwd', () => ({ value: '/Users/test/apps/acme/web' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test/apps/acme/web', surface: 'desktop', isInteractive: true })
  expect((await $.command.run({ command: 'slack-drafts', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })).text).toBe('2 drafts in the pane; 1 more for other Slack workspaces')

  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ key: 'copy-nick-1214-1000.md' })).toBeDefined()
  expect(await ui.find({ key: 'copy-sam-1214-0800.md' })).toBeDefined()
  expect(await ui.find({ key: 'copy-brandt-1214-0900.md' })).toBeUndefined()
  expect((await ui.find({ key: 'other-workspaces' }))?.props.label).toBe('Show 1 draft for other Slack workspaces')
  await ui.press({ key: 'other-workspaces' })
  await ui.unmount()

  const all = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect((await all.find({ key: 'other-workspaces' }))?.props.label).toBe('Hide other Slack workspaces')
  expect(await all.find({ key: 'copy-brandt-1214-0900.md' })).toBeDefined()
  expect(await all.find({ type: 'Text', text: 'other-co' })).toBeDefined()
  await all.unmount()
})

test('Sent moves the draft into sent/ and stamps it; the trash icon moves it to the Trash', async ($, on) => {
  const NAME = 'dmytro-1008-1320.md'
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? [{ name: NAME, kind: 'file' as const, size: DRAFT.length, mtimeMs: 1, isLink: false }] : [] }))
  on('fs.read', () => ({ value: DRAFT }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    return { value: ok }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'claudio', surface, ...PANE })
    expect(await ui.find({ key: `sent-${NAME}` })).toBeDefined()
    expect(await ui.find({ key: `del-${NAME}` })).toBeDefined()
    await ui.unmount()
  }

  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await ui.press({ key: `sent-${NAME}` })
  await ui.unmount()
  expect(runs).toContainEqual(['mkdir', '-p', `${DIR}/sent`])
  expect(runs).toContainEqual(['mv', `${DIR}/${NAME}`, `${DIR}/sent/${NAME}`])
  expect(runs).toContainEqual(['touch', `${DIR}/sent/${NAME}`])

  runs.length = 0
  const again = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  await again.press({ key: `del-${NAME}` })
  await again.unmount()
  const mv = runs.find(r => r[0] === 'mv')
  expect(mv?.[1]).toBe(`${DIR}/${NAME}`)
  expect(String(mv?.[2])).toStartWith('/Users/test/.Trash/')
})

test('moves sent drafts older than the option to the Trash at session start', { options: { sentDays: '7' } }, async ($, on) => {
  const clock = mock.clock(on)
  const DAY = 86_400_000
  await clock.advance(30 * DAY)
  const now = clock.now()
  const runs: string[][] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({
    value:
      e.path === `${DIR}/sent`
        ? [
            { name: 'old-1001-0900.md', kind: 'file' as const, size: 1, mtimeMs: now - 8 * DAY, isLink: false },
            { name: 'new-1018-0900.md', kind: 'file' as const, size: 1, mtimeMs: now - 2 * DAY, isLink: false },
          ]
        : [],
  }))
  on('fs.read', () => ({ value: '' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    return { value: ok }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  const moved = runs.filter(r => r[0] === 'mv').map(r => r[1])
  expect(moved).toEqual([`${DIR}/sent/old-1001-0900.md`])
})

test('on the phone, a saved draft shows as a card under its Write row', async ($, on) => {
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', () => ({ value: [] }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  await $.session.start({ cwd: '/Users/test', surface: 'mobile', isInteractive: true })

  const RAW = '---\npost_in: [DM with Jose](https://x.test/team/U1)\n---\nPR #946 is merged.'
  const row = (file_path: string) => ({
    component: 'ToolUse' as const,
    requestId: 't1',
    props: { tool_use_id: 't1', tool: 'Write', input: { file_path, content: RAW }, isRunning: false, isErrored: false, isInterrupted: false },
  })
  const phone = await $.ui.mount({ plugin: 'claudio', surface: 'mobile', ...row(`${DIR}/jose-1113-1122.md`) })
  expect(await phone.find({ type: 'Text', text: 'Slack draft for jose' })).toBeDefined()
  expect(await phone.find({ key: 'engine' })).toBeDefined()
  await phone.unmount()

  // the desktop already shows the file; and a write elsewhere is left alone on the phone too
  const desk = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...row(`${DIR}/jose-1113-1122.md`) })
  expect(await desk.find({ type: 'Text', text: 'Slack draft for jose' })).toBeUndefined()
  await desk.unmount()
  const other = await $.ui.mount({ plugin: 'claudio', surface: 'mobile', ...row('/Users/test/notes.md') })
  expect(await other.find({ type: 'Text', text: 'Slack draft for jose' })).toBeUndefined()
  await other.unmount()
})

test('/slack-drafts opens the pane and says how many drafts it holds', async ($, on) => {
  const opened: unknown[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? [{ name: 'jose-1113-1122.md', kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false }] : [] }))
  on('fs.read', () => ({ value: DRAFT }))
  on('ui.open', ($, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true as const } }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  const r = await $.command.run({ command: 'slack-drafts', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(JSON.stringify(r)).toContain('1 draft in the pane')
  expect(opened).toEqual(['slack-drafts'])
})

type File = { name: string; kind: 'file'; size: number; mtimeMs: number; isLink: boolean }
const file = (name: string, mtimeMs = 100): File => ({ name, kind: 'file', size: 1, mtimeMs, isLink: false })

test('a draft this session writes for another workspace opens the pane with it showing', async ($, on) => {
  let files: File[] = []
  const OTHER = '---\npost_in: [DM](https://other-co.slack.com/team/U1)\n---\nRelease is out.'
  const CONFIG = JSON.stringify({ projects: { '/Users/test/apps/acme': { slackWorkspace: 'acme-grid' } } })
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? files : [] }))
  on('fs.read', ($, e) => ({ value: e.path.endsWith('/work-status.json') ? CONFIG : OTHER }))
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('tool.call', ($, e) => {
    if (e.tool === 'Write') files = [file('brandt-1214-1119.md')]
    return { result: {}, text: '' }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/apps/acme' }))
  on('session.cwd', () => ({ value: '/Users/test/apps/acme' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test/apps/acme', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: `${DIR}/brandt-1214-1119.md`, content: OTHER })
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ key: 'copy-brandt-1214-1119.md' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'No drafts for acme-grid.' })).toBeDefined()
  expect((await ui.find({ key: 'other-workspaces' }))?.props.label).toBe('Hide other Slack workspaces')
  await ui.unmount()
})

test('a draft saved by any tool opens the pane; other calls leave it shut', async ($, on) => {
  let files: File[] = []
  const opened: unknown[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? files : [] }))
  on('fs.read', () => ({ value: DRAFT }))
  on('ui.open', ($, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true as const } }
  })
  on('tool.call', ($, e) => {
    if (e.tool === 'Write') files = [file('nick-1027-1202.md')]
    return { result: {}, text: '' }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: '/Users/test/notes.md' })
  expect(opened).toEqual([])
  await $.tool.call({ tool: 'Write', file_path: `${DIR}/nick-1027-1202.md`, content: DRAFT })
  expect(opened).toEqual(['slack-drafts'])
})

test('a draft moved away mid-read drops out instead of failing the list', async ($, on) => {
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? [file('gone-1027-1200.md', 200), file('nick-1027-1202.md')] : [] }))
  on('fs.read', ($, e) => {
    if (e.path.endsWith('gone-1027-1200.md')) throw new Error('ENOENT: no such file or directory')
    return { value: DRAFT }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  const r = await $.command.run({ command: 'slack-drafts', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(JSON.stringify(r)).toContain('1 draft in the pane')
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ key: 'del-nick-1027-1202.md' })).toBeDefined()
  expect(await ui.find({ key: 'del-gone-1027-1200.md' })).toBeUndefined()
  await ui.unmount()
})

test('/slack-drafts says where the drafts are when no pane is placed', async ($, on) => {
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? [file('nick-1027-1202.md')] : [] }))
  on('fs.read', () => ({ value: DRAFT }))
  on('ui.open', () => ({ value: { isPlaced: false as const, reason: 'no-surface' } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))

  await $.session.start({ cwd: '/Users/test', surface: 'mobile', isInteractive: true })
  const r = await $.command.run({ command: 'slack-drafts', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect(JSON.stringify(r)).toContain("1 draft in ~/Desktop/slack-drafts; the pane isn't shown here: no-surface")
})

// `$.store` in memory, readable by the test.
const memStore = (on: On, entries: Record<string, unknown>) => {
  const m = new Map<string, unknown>(Object.entries(entries))
  on('store.get', ($, e) => ({ value: m.get(e.key) }))
  on('store.set', ($, e) => {
    m.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', ($, e) => {
    m.delete(e.key)
    return { value: undefined }
  })
  return m
}

test('an upgrade from the artifact phone page says so once and clears what it left', async ($, on) => {
  const store = memStore(on, { phonePage: 'https://claude.ai/artifact/x', syncedPages: { 'https://claude.ai/artifact/x': {} }, phonePulledAt: 1 })
  const runs: string[][] = []
  const toasts: string[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', () => ({ value: '{}' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    return { value: ok }
  })
  on('ui.toast', ($, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test' }))

  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  expect(toasts.filter(t => t.includes('retired the claude.ai phone page')).length).toBe(1)
  const mv = runs.find(r => r[0] === 'mv' && r[1] === '/Users/test/.config/claudio/slack-drafts-phone-url')
  expect(String(mv?.[2])).toStartWith('/Users/test/.Trash/')
  expect(['phonePage', 'syncedPages', 'phonePulledAt'].filter(key => store.has(key))).toEqual([])

  // the next session has nothing left to retire
  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
  expect(toasts.filter(t => t.includes('retired the claude.ai phone page')).length).toBe(1)
})

// A project that lets the pane post to #agents (C1), with one draft for it and one for another channel.
const SENDABLE = 'sam-1214-1000.md'
const sendPane = async ($: Parameters<TestBody>[0], on: On, tag: string, answer: () => { result: unknown } | { deny: string }) => {
  const files: Record<string, string> = {
    [SENDABLE]: `---\npost_in: [#agents thread](https://acme.slack.com/archives/C1/p1797983019372989)\ntag: ${tag}\n---\n@sam looks good`,
    'nick-1214-0900.md': '---\npost_in: [#eng](https://acme.slack.com/archives/C2)\n---\nMerged it.',
  }
  const CONFIG = JSON.stringify({ projects: { '/Users/test/apps/acme': { slackWorkspace: 'acme', slackSend: { mcp: 'slack-acme', channels: { C1: '#agents' } } } } })
  const calls: unknown[] = []
  const runs: string[][] = []
  const toasts: string[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? Object.keys(files).map((name, i) => ({ name, kind: 'file' as const, size: 1, mtimeMs: 10 - i, isLink: false })) : [] }))
  on('fs.read', ($, e) => (e.path.endsWith('/work-status.json') ? { value: CONFIG } : e.path.startsWith(`${DIR}/`) ? { value: files[e.path.slice(DIR.length + 1)] ?? '' } : { deny: 'ENOENT' }))
  on('process.run', ($, e) => {
    runs.push([...e.argv])
    return { value: ok }
  })
  on('tool.call', ($, { tool, channel_id, message, thread_ts }: { tool: string; channel_id?: unknown; message?: unknown; thread_ts?: unknown }) => {
    calls.push({ tool, channel_id, message, thread_ts })
    return answer()
  })
  on('ui.toast', ($, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/apps/acme' }))
  on('session.cwd', () => ({ value: '/Users/test/apps/acme' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  await $.session.start({ cwd: '/Users/test/apps/acme', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  return { ui, calls, moves: () => runs.filter(r => r[0] === 'mv' && r[1] === `${DIR}/${SENDABLE}`), toasts }
}

test('a draft for a channel the project lists has a send button in place of the copy, and posts once', async ($, on) => {
  const { ui, calls, moves, toasts } = await sendPane($, on, '[Sam Park](https://acme.slack.com/team/U1)', () => ({ result: {} }))
  expect((await ui.find({ key: `send-${SENDABLE}` }))?.props.label).toBe('Reply in #agents')
  expect(await ui.find({ key: `copy-${SENDABLE}` })).toBeUndefined()
  expect(await ui.find({ key: 'copy-nick-1214-0900.md' })).toBeDefined()
  expect(await ui.find({ key: 'send-nick-1214-0900.md' })).toBeUndefined()
  expect(calls).toEqual([])

  await ui.press({ key: `send-${SENDABLE}` })
  await ui.press({ key: `send-${SENDABLE}` })
  await ui.unmount()
  expect(calls).toEqual([{ tool: 'mcp__slack-acme__slack_send_message', channel_id: 'C1', message: '<@U1> looks good', thread_ts: '1797983019.372989' }])
  expect(moves()).toEqual([['mv', `${DIR}/${SENDABLE}`, `${DIR}/sent/${SENDABLE}`]])
  expect(toasts).toContain('Posted to #agents')
})

test('a slackSend setting added while the drafts stay the same shows the send button on the next open', async ($, on) => {
  let config = JSON.stringify({ projects: { '/Users/test/apps/acme': { slackWorkspace: 'acme' } } })
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => ({ value: e.path === DIR ? [{ name: SENDABLE, kind: 'file' as const, size: 1, mtimeMs: 1, isLink: false }] : [] }))
  on('fs.read', ($, e) =>
    e.path.endsWith('/work-status.json')
      ? { value: config }
      : e.path === `${DIR}/${SENDABLE}`
        ? { value: '---\npost_in: [#agents](https://acme.slack.com/archives/C1)\n---\nlooks good' }
        : { deny: 'ENOENT' },
  )
  on('process.run', () => ({ value: ok }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('session.start', () => ({ cwd: '/Users/test/apps/acme' }))
  on('session.cwd', () => ({ value: '/Users/test/apps/acme' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  await $.session.start({ cwd: '/Users/test/apps/acme', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...PANE })
  expect(await ui.find({ key: `copy-${SENDABLE}` })).toBeDefined()

  config = JSON.stringify({ projects: { '/Users/test/apps/acme': { slackWorkspace: 'acme', slackSend: { mcp: 'slack-acme', channels: { C1: '#agents' } } } } })
  // /reload-plugins runs session.start again and keeps $.state, so the held drafts still match the folder
  await $.session.start({ cwd: '/Users/test/apps/acme', surface: 'desktop', isInteractive: true })
  const label = (await ui.find({ key: `send-${SENDABLE}` }))?.props.label
  await ui.unmount()
  expect(label).toBe('Send to #agents')
})

test('a post Slack refuses keeps the draft and can be tried again', async ($, on) => {
  const { ui, calls, moves, toasts } = await sendPane($, on, '[Sam Park](https://acme.slack.com/team/U1)', () => ({ deny: 'not in channel' }))
  await ui.press({ key: `send-${SENDABLE}` })
  expect(moves()).toEqual([])
  expect(toasts.join()).toContain('not in channel')
  await ui.press({ key: `send-${SENDABLE}` })
  await ui.unmount()
  expect(calls.length).toBe(2)
})

test('a draft that tags someone the tag line does not name is not posted', async ($, on) => {
  const { ui, calls, moves, toasts } = await sendPane($, on, '[Nick Conn](https://acme.slack.com/team/U2)', () => ({ result: {} }))
  await ui.press({ key: `send-${SENDABLE}` })
  await ui.unmount()
  expect(calls).toEqual([])
  expect(moves()).toEqual([])
  expect(toasts.join()).toContain('@sam')
})
