import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const DIR = '/Users/test/Desktop/slack-drafts'
const URL = 'https://drafts-test.vercel.app'
const NAME = 'jose-1114-2132.md'
const LOCK = `${DIR}/.making-page`
const DRAFT = 'Review is done on [PR #950](https://example.com/950), merge when ready.'
const PAGE_HTML = '<html><script src="slack-html.js"></script><script>app()</script></html>'
// `$&` is a replacement pattern in String.replace: the inlined script must keep it as written
const PAGE_JS = 'var SlackHtml = s => s.replace(/x/, "$&")'
const ok = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

type Call = { url: string; method: string; body?: string; auth?: string }
type Answer = { text?: string; isError?: boolean; deny?: string }

// `$.store` in memory, readable by the test.
const memStore = (on: On, entries: Record<string, unknown> = {}) => {
  const m = new Map<string, unknown>(Object.entries(entries))
  on('store.get', ($, e) => ({ value: m.get(e.key) }))
  on('store.set', ($, e) => {
    m.set(e.key, e.value)
    return { value: undefined }
  })
  return m
}

// A Mac with the keychain item (or without it), one drafts folder and a page that answers `reply`.
type Opts = {
  linked?: boolean
  token?: () => string
  files?: () => { name: string; mtimeMs: number }[]
  listFails?: boolean
  mvFails?: boolean
  // the page-making lock on disk: `at` is when another session made it (ms since the epoch), unset when free
  lock?: { at?: number }
  reply?: (c: Call) => { status: number; text: string }
  tool?: (input: Record<string, unknown>) => Answer
}
const setup = (on: On, opts: Opts) => {
  const runs: string[][] = []
  const calls: Call[] = []
  const toasts: string[] = []
  on('env.get', ($, e) => ({ value: e.name === 'HOME' ? '/Users/test' : undefined }))
  on('fs.list', ($, e) => {
    if (opts.listFails) throw new Error('EACCES: permission denied')
    return {
    value: e.path === DIR ? (opts.files?.() ?? []).map(f => ({ ...f, kind: 'file' as const, size: DRAFT.length, isLink: false })) : [],
  }
  })
  on('fs.read', ($, e) => ({ value: e.path.endsWith('/artifact/index.html') ? PAGE_HTML : e.path.endsWith('/slack-html.js') ? PAGE_JS : DRAFT }))
  on('fs.stat', ($, e) => {
    const at = opts.lock?.at
    if (e.path !== LOCK || at === undefined) throw new Error('ENOENT')
    return { value: { kind: 'dir' as const, size: 0, mtimeMs: at, isLink: false } }
  })
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_ROOT: '/plugin' } }))
  on('process.run', ($, e) => {
    if (e.argv[0] === 'security') {
      if (opts.linked === false) return { value: { ...ok, exitCode: 44, stderr: 'could not be found' } }
      return { value: { ...ok, stdout: e.argv.includes('url') ? `${URL}\n` : `${opts.token?.() ?? 'tok'}\n` } }
    }
    runs.push([...e.argv])
    if (e.argv[0] === 'rmdir' && e.argv[1] === LOCK && opts.lock) opts.lock.at = undefined
    if (e.argv[0] === 'mkdir' && e.argv[1] === LOCK && opts.lock?.at !== undefined) return { value: { ...ok, exitCode: 1, stderr: 'mkdir: File exists' } }
    if (opts.mvFails && e.argv[0] === 'mv') return { value: { ...ok, exitCode: 1, stderr: 'mv: Operation not permitted' } }
    return { value: ok }
  })
  on('http.fetch', ($, e) => {
    const c: Call = { url: e.url, method: e.init?.method ?? 'GET', body: typeof e.init?.body === 'string' ? e.init.body : undefined, auth: e.init?.headers?.Authorization }
    calls.push(c)
    const { status, text } = opts.reply?.(c) ?? { status: 200, text: '{}' }
    return { value: { status, ok: status >= 200 && status < 300, headers: {}, text } }
  })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const tools: Record<string, unknown>[] = []
  on('tool.call', ($, e) => {
    const input = e as unknown as Record<string, unknown>
    tools.push(input)
    const r = opts.tool?.(input) ?? { text: '' }
    if (r.deny !== undefined) return { deny: r.deny }
    return r.isError ? { result: {}, isError: true as const, text: r.text ?? '' } : { result: {}, text: r.text ?? '' }
  })
  on('session.start', () => ({ cwd: '/Users/test' }))
  return { runs, calls, toasts, tools }
}

const SESSION = { cwd: '/Users/test', surface: 'desktop', isInteractive: true } as const
const VERCEL = { options: { page: 'vercel' } } as const
const ARTIFACT = { options: { page: 'artifact' } } as const

test('vercel: not set up: one nudge, no requests, and no keychain item read as a link', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on)
  const { calls, toasts } = setup(on, { linked: false, files: () => [{ name: NAME, mtimeMs: 1 }] })
  await $.session.start(SESSION)
  await clock.advance(10_000)
  expect(calls).toEqual([])
  expect(toasts).toEqual(['slack-drafts-mobile: run /slack-drafts-mobile to put your Slack drafts on your phone'])
  expect(store.get('nudged')).toBe(true)
  // a second session stays quiet
  await $.session.start(SESSION)
  expect(toasts.length).toBe(1)
})

test('vercel: a new draft is pushed once with the token, and a removed one is deleted from the page', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on)
  let files = [{ name: NAME, mtimeMs: 100 }]
  const { calls } = setup(on, { files: () => files, reply: c => ({ status: 200, text: c.method === 'GET' ? '{"drafts":[]}' : '{}' }) })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  await clock.advance(3_000)
  const puts = calls.filter(c => c.method === 'PUT')
  expect(puts.length).toBe(1)
  expect(puts[0]?.url).toBe(`${URL}/api/drafts?name=${NAME}`)
  expect(puts[0]?.auth).toBe('Bearer tok')
  expect(JSON.parse(puts[0]?.body ?? '{}')).toEqual({ md: DRAFT, savedAt: 100 })
  expect(store.get('pushed')).toEqual({ [NAME]: 100 })

  files = []
  await clock.advance(3_000)
  expect(calls.filter(c => c.method === 'DELETE').map(c => c.url)).toEqual([`${URL}/api/drafts?name=${NAME}`])
  expect(store.get('pushed')).toEqual({})
})

test('vercel: Sent on the phone moves the file into sent/, deletes it from the page and toasts', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on, { pushed: { [NAME]: 100 } })
  const { runs, calls, toasts } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    reply: c => ({ status: 200, text: c.method === 'GET' ? JSON.stringify({ drafts: [{ name: NAME, state: 'sent', actedAt: 500 }] }) : '{}' }),
  })
  await $.session.start(SESSION)
  await clock.advance(15_000)
  await clock.advance(1_000)
  expect(runs).toContainEqual(['mv', `${DIR}/${NAME}`, `${DIR}/sent/${NAME}`])
  expect(calls.some(c => c.method === 'DELETE' && c.url.endsWith(`?name=${NAME}`))).toBe(true)
  expect(toasts).toContain('From the phone: 1 marked sent')
})

test('vercel: a delete on the phone goes to the Trash, but a draft saved again after the tap stays', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  const EDITED = 'nick-1114-2140.md'
  memStore(on, { pushed: { [NAME]: 100, [EDITED]: 900 } })
  const { runs } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }, { name: EDITED, mtimeMs: 900 }],
    reply: c => ({
      status: 200,
      text: c.method === 'GET' ? JSON.stringify({ drafts: [{ name: NAME, state: 'deleted', actedAt: 500 }, { name: EDITED, state: 'deleted', actedAt: 500 }] }) : '{}',
    }),
  })
  await $.session.start(SESSION)
  await clock.advance(15_000)
  await clock.advance(1_000)
  expect(runs.some(r => r[0] === 'mv' && r[1] === `${DIR}/${NAME}` && String(r[2]).startsWith('/Users/test/.Trash/'))).toBe(true)
  expect(runs.some(r => r[0] === 'mv' && r[1] === `${DIR}/${EDITED}`)).toBe(false)
})

test('vercel: nothing pushed means no reads of the page', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  const { calls } = setup(on, { files: () => [] })
  await $.session.start(SESSION)
  await clock.advance(20_000)
  expect(calls.filter(c => c.method === 'GET')).toEqual([])
})

test('vercel: a refused token warns once and retries only after the next minute reads the keychain', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  const { calls, toasts } = setup(on, { files: () => [{ name: NAME, mtimeMs: 100 }], reply: () => ({ status: 401, text: '{"error":"unauthorized"}' }) })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  await clock.advance(9_000)
  expect(calls.length).toBe(1)
  await clock.advance(60_000)
  expect(calls.length).toBe(2)
  expect(toasts.filter(t => t.includes('refused this Mac')).length).toBe(1)
})

test('vercel: a rotated token reaches a running session within a minute', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  let token = 'old'
  let files = [{ name: NAME, mtimeMs: 100 }]
  const { calls } = setup(on, { token: () => token, files: () => files })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  token = 'new'
  await clock.advance(60_000)
  files = [{ name: NAME, mtimeMs: 200 }]
  await clock.advance(3_000)
  const puts = calls.filter(c => c.method === 'PUT')
  expect(puts.map(c => c.auth)).toEqual(['Bearer old', 'Bearer new'])
})

test('vercel: a refused draft is pushed once, not every tick, and the toast names it', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  const { calls, toasts } = setup(on, { files: () => [{ name: NAME, mtimeMs: 100 }], reply: c => ({ status: c.method === 'PUT' ? 400 : 200, text: c.method === 'PUT' ? '{"error":"bad draft"}' : '{"drafts":[]}' }) })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  await clock.advance(3_000)
  await clock.advance(3_000)
  expect(calls.filter(c => c.method === 'PUT').length).toBe(1)
  expect(toasts.some(t => t.includes(NAME) && t.includes('bad draft'))).toBe(true)
})

test('vercel: a move that fails keeps the row on the page and says so', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on, { pushed: { [NAME]: 100 } })
  const { calls, toasts } = setup(on, {
    mvFails: true,
    files: () => [{ name: NAME, mtimeMs: 100 }],
    reply: c => ({ status: 200, text: c.method === 'GET' ? JSON.stringify({ drafts: [{ name: NAME, state: 'sent', actedAt: 500 }] }) : '{}' }),
  })
  await $.session.start(SESSION)
  await clock.advance(15_000)
  await clock.advance(1_000)
  expect(calls.some(c => c.method === 'DELETE')).toBe(false)
  expect(toasts.some(t => t.includes(`could not move ${NAME}`))).toBe(true)
})

test('vercel: an unreadable folder deletes nothing from the page', VERCEL, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on, { pushed: { [NAME]: 100 } })
  const { calls } = setup(on, {
    listFails: true,
    reply: c => ({ status: 200, text: c.method === 'GET' ? JSON.stringify({ drafts: [{ name: NAME, state: 'sent', actedAt: 500 }] }) : '{}' }),
  })
  await $.session.start(SESSION)
  await clock.advance(15_000)
  expect(calls.some(c => c.method === 'DELETE')).toBe(false)
})

// ── the Artifact page (the default) ──

type Input = Record<string, unknown>
const T = (name: string) => `mcp__claude-artifacts__${name}`
const PAGE = 'https://claude.ai/artifact/Pinned1'
const SLUG = '11111111-1111-4111-8111-111111111111'
const MADE = 'https://claude.ai/artifact/Made1'
const MADE_SLUG = '22222222-2222-4222-8222-222222222222'
const row = (url: string, slug: string, extra: Input = {}) => ({ slug, title: 'Slack Drafts', rel: 'mine', url, pinned: false, ...extra })
const listing = (...rows: Input[]) => JSON.stringify({ artifacts: rows, note: 'Your artifacts.' })
const LISTED = listing({ slug: 'o', title: 'Week Ending October 14', rel: 'mine', url: 'https://claude.ai/artifact/Other1' }, row(PAGE, SLUG, { pinned: true }))
const KEPT = { artifactPage: { url: PAGE, slug: SLUG } }
// db_query's answer: a summary line, then one JSON document per line inside a tag
const query = (...docs: Input[]) => [`${docs.length} documents`, '<untrusted-document-ab12>', ...docs.map(d => JSON.stringify(d)), '</untrusted-document-ab12>'].join('\n')
const tomb = (name: string, savedAt: number, sent: boolean) => ({ id: `${name}-phone-${savedAt}`, version: 1, updatedAt: '', data: { deleted: true, from: 'phone', name, savedAt, sent } })
// the connector, tool by tool: a listing with the pinned page, and 'ok' to the rest unless a test says otherwise
const connector =
  (over: Record<string, (i: Input) => Answer> = {}) =>
  (i: Input): Answer => {
    const name = String(i.tool).replace(T(''), '')
    return over[name]?.(i) ?? (name === 'list_artifacts' ? { text: LISTED } : { text: 'ok' })
  }
const MAKES = {
  publish_version: () => ({ text: `Published ${MADE_SLUG}, version v1.` }),
  get_artifact: () => ({ text: JSON.stringify({ slug: MADE_SLUG, url: MADE, version: 'v1', title: 'Slack Drafts', read: 'owner' }) }),
}
const named = (tools: Input[], name: string) => tools.filter(t => t.tool === T(name))
const writes = (tools: Input[]) => named(tools, 'db_write')
const opsOf = (t: Input | undefined) => (t?.ops ?? []) as { op: string; path: string; data?: Input; ifVersion?: number }[]

test('artifact: the first run adopts the pinned page and remembers it; a draft goes as a new row, a removed one as a tombstone', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on)
  let files = [{ name: NAME, mtimeMs: 100 }]
  const { tools } = setup(on, { files: () => files, tool: connector() })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  await clock.advance(3_000)
  expect(store.get('artifactPage')).toEqual({ url: PAGE, slug: SLUG })
  expect(writes(tools).length).toBe(1)
  expect(writes(tools)[0]?.slug).toBe(SLUG)
  const [w] = opsOf(writes(tools)[0])
  expect(w?.op).toBe('set')
  expect(w?.path.startsWith('drafts/jose-1114-2132-')).toBe(true)
  expect(w?.data).toEqual({ name: NAME, md: DRAFT, savedAt: 100 })
  expect(store.get('artifactSynced')).toEqual({ [PAGE]: { [NAME]: 100 } })

  files = []
  await clock.advance(3_000)
  const [last] = opsOf(writes(tools).at(-1))
  expect(last?.data?.name).toBe(NAME)
  expect(last?.data?.deleted).toBe(true)
  expect(store.get('artifactSynced')).toEqual({ [PAGE]: {} })
  expect(named(tools, 'publish_version')).toEqual([])
})

test('artifact: Sent on the phone moves the file into sent/, but a draft saved again after the tap stays', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const EDITED = 'nick-1114-2140.md'
  memStore(on, { ...KEPT, artifactSynced: { [PAGE]: { [NAME]: 100, [EDITED]: 900 } } })
  const { runs, toasts } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }, { name: EDITED, mtimeMs: 900 }],
    tool: connector({ db_query: () => ({ text: query(tomb(NAME, 500, true), tomb(EDITED, 500, false)) }) }),
  })
  await $.session.start(SESSION)
  await clock.advance(30_000)
  await clock.advance(1_000)
  expect(runs).toContainEqual(['mv', `${DIR}/${NAME}`, `${DIR}/sent/${NAME}`])
  expect(runs.some(r => r[0] === 'mv' && r[1] === `${DIR}/${EDITED}`)).toBe(false)
  expect(toasts).toContain('From the phone: 1 marked sent')
})

test('artifact: a delete on the phone moves the file to the Trash', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on, { ...KEPT, artifactSynced: { [PAGE]: { [NAME]: 100 } } })
  const { runs, tools } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({ db_query: () => ({ text: query(tomb(NAME, 500, false)) }) }),
  })
  await $.session.start(SESSION)
  await clock.advance(31_000)
  expect(runs.some(r => r[0] === 'mv' && r[1] === `${DIR}/${NAME}` && String(r[2]).startsWith('/Users/test/.Trash/'))).toBe(true)
  const { tool_use_id: _, ...queried } = named(tools, 'db_query')[0] ?? {}
  expect(queried).toEqual({
    tool: T('db_query'),
    slug: SLUG,
    collection: 'drafts',
    where: [{ field: 'from', op: '==', value: 'phone' }],
    limit: 1000,
  })
})

test('artifact: no Slack Drafts page anywhere: one is made with an owner-only database, pinned and remembered', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on)
  let listed = listing()
  const { tools, toasts, runs } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({
      list_artifacts: () => ({ text: listed }),
      ...MAKES,
      pin_artifact: () => {
        listed = listing(row(MADE, MADE_SLUG, { pinned: true }))
        return { text: 'ok' }
      },
    }),
  })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  const [pub] = named(tools, 'publish_version')
  expect(pub?.title).toBe('Slack Drafts')
  // slack-html.js inlined as written, `$&` included
  expect(pub?.content).toBe(`<html><script>\n${PAGE_JS}\n</script><script>app()</script></html>`)
  const [declared] = named(tools, 'declare_capabilities')
  expect(declared?.slug).toBe(MADE_SLUG)
  expect(declared?.base_version).toBe('v1')
  expect(declared?.capabilities).toEqual({ db: { rules: [{ path: 'drafts', read: 'owner', write: 'owner' }] }, user: {} })
  expect(named(tools, 'pin_artifact').map(t => t.slug)).toEqual([MADE_SLUG])
  expect(store.get('artifactPage')).toEqual({ url: MADE, slug: MADE_SLUG })
  expect(runs).toContainEqual(['rmdir', LOCK])
  expect(writes(tools).map(t => t.slug)).toEqual([MADE_SLUG])
  expect(toasts.some(t => t.includes(MADE))).toBe(true)
  // the next lookup keeps the remembered page and makes no other
  await clock.advance(5 * 60_000)
  expect(named(tools, 'publish_version').length).toBe(1)
  expect(toasts.filter(t => t.includes("can't open"))).toEqual([])
})

test('artifact: a page another session is making: this one makes none, and takes over once the lock is stale', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  const lock: { at?: number } = { at: Date.now() }
  const { tools, runs } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    lock,
    tool: connector({ list_artifacts: () => ({ text: listing() }), ...MAKES }),
  })
  await $.session.start(SESSION)
  await clock.advance(60_000)
  expect(named(tools, 'publish_version')).toEqual([])
  expect(writes(tools)).toEqual([])
  // the next lookup, 5 minutes in, finds a lock older than 2 minutes: the session that made it died
  lock.at = Date.now() - 3 * 60_000
  await clock.advance(4 * 60_000 + 3_000)
  expect(named(tools, 'publish_version').length).toBe(1)
  expect(writes(tools).map(t => t.slug)).toEqual([MADE_SLUG])
  expect(runs.filter(r => r[0] === 'mkdir' && r[1] === LOCK).length).toBe(3)
})

test("artifact: a remembered page this session's account can't see: one warning, nothing synced, nothing made", ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const ELSEWHERE = { url: 'https://claude.ai/artifact/Elsewhere1', slug: '33333333-3333-4333-8333-333333333333' }
  const store = memStore(on, { artifactPage: ELSEWHERE })
  const { tools, toasts } = setup(on, { files: () => [{ name: NAME, mtimeMs: 100 }], tool: connector(MAKES) })
  await $.session.start(SESSION)
  await clock.advance(10 * 60_000)
  expect(writes(tools)).toEqual([])
  expect(named(tools, 'publish_version')).toEqual([])
  expect(store.get('artifactPage')).toEqual(ELSEWHERE)
  expect(toasts.filter(t => t.includes("can't open your Slack Drafts page")).length).toBe(1)
})

test("artifact: a session without the connector keeps the drafts on the Mac and says so once", ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on)
  const { tools, toasts } = setup(on, { files: () => [{ name: NAME, mtimeMs: 100 }], tool: () => ({ deny: 'No such tool: mcp__claude-artifacts__list_artifacts' }) })
  await $.session.start(SESSION)
  await clock.advance(10 * 60_000)
  expect(tools.filter(t => t.tool !== T('list_artifacts'))).toEqual([])
  expect(toasts.filter(t => t.includes("can't list your Artifacts")).length).toBe(1)
  expect(store.get('artifactPage')).toBe(undefined)
  expect(store.get('nudged')).toBe(undefined)
})

test('artifact: a remembered page deleted on claude.ai: another listed page is taken', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const OTHER = { url: 'https://claude.ai/artifact/Unpinned1', slug: '44444444-4444-4444-8444-444444444444' }
  const store = memStore(on, KEPT)
  const { tools } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({ list_artifacts: () => ({ text: listing(row(PAGE, SLUG, { pinned: true, soft_deleted: true }), row(OTHER.url, OTHER.slug)) }) }),
  })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  expect(store.get('artifactPage')).toEqual(OTHER)
  expect(writes(tools).map(t => t.slug)).toEqual([OTHER.slug])
})

test('artifact: a remembered page deleted on claude.ai and none other: a new one is made', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on, KEPT)
  const { tools } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({ list_artifacts: () => ({ text: listing(row(PAGE, SLUG, { pinned: true, soft_deleted: true })) }), ...MAKES }),
  })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  expect(named(tools, 'publish_version').length).toBe(1)
  expect(store.get('artifactPage')).toEqual({ url: MADE, slug: MADE_SLUG })
  expect(writes(tools).map(t => t.slug)).toEqual([MADE_SLUG])
})

test('artifact: a write the connector answers "not found" drops the page, and the next lookup sends the drafts to the one found', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const NEW = { url: 'https://claude.ai/artifact/Pinned2', slug: '55555555-5555-4555-8555-555555555555' }
  const store = memStore(on, KEPT)
  let listed = LISTED
  const { tools, toasts } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({
      list_artifacts: () => ({ text: listed }),
      db_write: i => {
        if (i.slug !== SLUG) return { text: 'ok' }
        listed = listing(row(PAGE, SLUG, { soft_deleted: true }), row(NEW.url, NEW.slug, { pinned: true }))
        return { isError: true, text: 'not found' }
      },
    }),
  })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  // no retry storm: nothing is written until the next lookup
  await clock.advance(60_000)
  expect(writes(tools).map(t => t.slug)).toEqual([SLUG])
  await clock.advance(4 * 60_000)
  expect(writes(tools).map(t => t.slug)).toEqual([SLUG, NEW.slug])
  expect(store.get('artifactPage')).toEqual(NEW)
  expect(toasts.filter(t => t.includes('the phone page failed (not found)')).length).toBe(1)
})

test("artifact: a refused publish lets go of the lock, says so once, and remembers nothing", ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on)
  const { tools, toasts, runs } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({ list_artifacts: () => ({ text: listing() }), publish_version: () => ({ isError: true, text: 'publishing is turned off' }) }),
  })
  await $.session.start(SESSION)
  await clock.advance(10 * 60_000)
  expect(named(tools, 'publish_version').length).toBe(3)
  expect(named(tools, 'declare_capabilities')).toEqual([])
  expect(runs.filter(r => r[0] === 'rmdir' && r[1] === LOCK).length).toBe(3)
  expect(store.get('artifactPage')).toBe(undefined)
  expect(writes(tools)).toEqual([])
  expect(toasts.filter(t => t.includes("couldn't make a Slack Drafts page (publishing is turned off)")).length).toBe(1)
})

test('artifact: a refused write of one document keeps the page', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  memStore(on, KEPT)
  const { tools } = setup(on, {
    files: () => [{ name: NAME, mtimeMs: 100 }],
    tool: connector({ db_write: () => ({ isError: true, text: '{"error":{"code":"version_mismatch","message":"the document has changed since the version this write was pinned to"}}' }) }),
  })
  await $.session.start(SESSION)
  await clock.advance(9_000)
  expect(writes(tools).map(t => t.slug)).toEqual([SLUG, SLUG, SLUG])
})

test('no page picked: a Vercel page set up before 0.3 keeps syncing, and the Artifacts are left alone', async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  const { calls, tools } = setup(on, { files: () => [{ name: NAME, mtimeMs: 100 }], tool: connector() })
  await $.session.start(SESSION)
  await clock.advance(6_000)
  expect(calls.filter(c => c.method === 'PUT').length).toBe(1)
  expect(tools).toEqual([])
})

test('no page picked and no Vercel page: drafts go to the Artifact page', async ($, on) => {
  const clock = mock.clock(on)
  memStore(on)
  const { calls, tools } = setup(on, { linked: false, files: () => [{ name: NAME, mtimeMs: 100 }], tool: connector() })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  expect(calls).toEqual([])
  expect(writes(tools).length).toBe(1)
})

test('artifact: after moving a tapped draft, the push deletes the tap and tells the page the file moved', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on, { ...KEPT, artifactSynced: { [PAGE]: { [NAME]: 100 } } })
  const env: { runs: string[][] } = { runs: [] }
  const moved = () => env.runs.some(r => r[0] === 'mv' && r[1] === `${DIR}/${NAME}`)
  const s = setup(on, {
    files: () => (moved() ? [] : [{ name: NAME, mtimeMs: 100 }]),
    tool: connector({ db_query: () => ({ text: query(tomb(NAME, 500, true)) }) }),
  })
  env.runs = s.runs
  await $.session.start(SESSION)
  await clock.advance(31_000)
  const ops = opsOf(writes(s.tools).at(-1))
  expect(ops.map(w => w.op)).toEqual(['set', 'delete'])
  expect(ops[0]?.data?.deleted).toBe(true)
  expect(ops[1]).toEqual({ op: 'delete', path: `drafts/${NAME}-phone-500`, ifVersion: 1 })
  expect(store.get('artifactSynced')).toEqual({ [PAGE]: {} })
})

test('artifact: more than 50 drafts go in batches of 50, and a batch that fails keeps the ones before it sent', ARTIFACT, async ($, on) => {
  const clock = mock.clock(on)
  const store = memStore(on, KEPT)
  const many = Array.from({ length: 60 }, (_, i) => ({ name: `d${i}-1114-2132.md`, mtimeMs: 100 }))
  let batches = 0
  const { tools, toasts } = setup(on, {
    files: () => many,
    tool: connector({ db_write: () => (++batches === 2 ? { isError: true, text: 'batch body over 1 MiB' } : { text: 'ok' }) }),
  })
  await $.session.start(SESSION)
  await clock.advance(3_000)
  expect(writes(tools).map(t => opsOf(t).length)).toEqual([50, 10])
  expect(Object.keys((store.get('artifactSynced') as Record<string, Record<string, number>>)[PAGE] ?? {}).length).toBe(50)
  expect(toasts.filter(t => t.includes('the phone page failed')).length).toBe(1)
  // the next tick sends only the 10 that didn't land
  await clock.advance(3_000)
  expect(writes(tools).map(t => opsOf(t).length)).toEqual([50, 10, 10])
})

