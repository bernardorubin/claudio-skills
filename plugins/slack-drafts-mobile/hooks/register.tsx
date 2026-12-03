import type { EngineInterface, HttpResponse, Register } from 'claude-code'

// Syncs ~/Desktop/slack-drafts (the folder /write-slack-message saves to) with a phone
// page, one of two the user picks in /slack-drafts-mobile (the `page` option):
// - artifact (the default): their own pinned "Slack Drafts" Artifact, found (or made) once and
//   remembered in the store, so every session syncs to the one page the phone opens;
// - vercel: a page on their own Vercel deployment, over plain HTTPS, so it works in every
//   session whatever Claude tools it has. Its link and token live in the macOS keychain.
// Neither page reaches the Mac: a tap there only marks the draft, and this mod moves the
// file when it next reads the page.

const SERVICE = 'claudio-slack-drafts-mobile'
const PUSH_MS = 3_000
// 15 s keeps an always-on Mac to about 173K Upstash commands a month; the free plan allows 500K
const PULL_MS = 15_000
const LINK_MS = 60_000

type File = { name: string; path: string; mtimeMs: number }
type Link = { url: string; token: string }
type Row = { name: string; state: 'open' | 'sent' | 'deleted'; actedAt: number }

const home = async ($: EngineInterface) => (await $.env.get('HOME')) ?? ''
const dirOf = async ($: EngineInterface) =>
  (await $.env.get('SLACK_DRAFTS_DIR')) ?? `${await home($)}/Desktop/slack-drafts`

const secret = async ($: EngineInterface, account: 'url' | 'token') => {
  const r = await $.process.run(['security', 'find-generic-password', '-s', SERVICE, '-a', account, '-w']).catch(() => null)
  return r?.exitCode === 0 ? r.stdout.trim() : ''
}

const readLink = async ($: EngineInterface, s: Sync): Promise<Link | null> => {
  const [raw, token] = await Promise.all([secret($, 'url'), secret($, 'token')])
  const url = raw.replace(/\/+$/, '')
  if (/^https:\/\/[^\s/]+$/.test(url) && token !== '') return { url, token }
  if (raw !== '' || token !== '') warn($, s, 'the keychain holds half a link or a URL that is not https://. Run /slack-drafts-mobile.')
  return null
}

// null when the folder can't be read: a tick then skips, rather than reading it as empty and deleting every row on the page
const listFiles = async ($: EngineInterface): Promise<File[] | null> => {
  const dir = await dirOf($)
  const entries = await $.fs.list(dir).catch(() => null)
  if (entries === null) return null
  return entries
    .filter(f => f.kind === 'file' && f.name.endsWith('.md'))
    .map(f => ({ name: f.name, path: `${dir}/${f.name}`, mtimeMs: f.mtimeMs }))
}

// ponytail: moved to ~/.Trash, not unlinked, so a misclick on the phone is recoverable from Finder
const moveToTrash = async ($: EngineInterface, f: File) =>
  $.process.run(['mv', f.path, `${await home($)}/.Trash/${f.name.replace(/\.md$/, '')} ${Date.now()}.md`])

// Same as claudio's pane: sent/ tells a skill the message went out, and touch stamps the send time its prune reads.
const moveToSent = async ($: EngineInterface, f: File) => {
  const dir = `${await dirOf($)}/sent`
  const made = await $.process.run(['mkdir', '-p', dir])
  if (made.exitCode !== 0) return made
  const to = `${dir}/${f.name}`
  const r = await $.process.run(['mv', f.path, to])
  if (r.exitCode === 0) await $.process.run(['touch', to])
  return r
}

// What this Mac has put on the page: name -> the mtime it pushed. Shared by every session (the store).
const pushedOf = async ($: EngineInterface) => ((await $.store.get('pushed')) ?? {}) as Record<string, number>

// The session's own state: the Vercel link it read or the Artifact page it uses, whether a tick is running, the warnings it gave.
type Sync = { link: Link | null; page: Page | null; busy: boolean; warned: Set<string> }

// one toast per kind per session (the text, unless a kind is given), never a block on anything
const warn = ($: EngineInterface, s: Sync, text: string, kind = text) => {
  if (s.warned.has(kind)) return
  s.warned.add(kind)
  $.ui.toast(`slack-drafts-mobile: ${text}`, { timeoutMs: 15_000 })
}

const call = async ($: EngineInterface, s: Sync, l: Link, method: string, query: string, body?: unknown): Promise<HttpResponse> => {
  const r = await $.http
    .fetch(`${l.url}/api/drafts${query}`, {
      method,
      headers: { Authorization: `Bearer ${l.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    .catch((e: unknown) => ({ status: 0, ok: false, headers: {}, text: e instanceof Error ? e.message : String(e) }))
  if (r.status === 401) {
    // a rotated token: read the keychain again on the next minute's check
    s.link = null
    warn($, s, 'the phone page refused this Mac. Run /slack-drafts-mobile to set it up again.')
  } else if (!r.ok && r.status !== 400) {
    const why = r.status === 0 ? r.text : `HTTP ${r.status} ${r.text.slice(0, 120)}`
    warn($, s, `the phone page failed (${why}). Drafts stay on the Mac and sync once it answers.`, 'failed')
  }
  return r
}

const push = async ($: EngineInterface, s: Sync, l: Link) => {
  const files = await listFiles($)
  if (files === null) return
  const pushed = await pushedOf($)
  const changed = files.filter(f => pushed[f.name] !== f.mtimeMs)
  const gone = Object.keys(pushed).filter(name => !files.some(f => f.name === name))
  if (changed.length === 0 && gone.length === 0) return
  const next = { ...pushed }
  for (const f of changed) {
    const md = await $.fs.read(f.path).catch(() => null)
    if (md === null) continue
    const r = await call($, s, l, 'PUT', `?name=${encodeURIComponent(f.name)}`, { md, savedAt: f.mtimeMs })
    // a 400 (a name or size the page refuses) is recorded too, so it isn't retried every 3 s
    if (r.ok || r.status === 400) next[f.name] = f.mtimeMs
    if (r.status === 400) warn($, s, `${f.name} was not sent to the phone page (${r.text.slice(0, 120)}).`)
  }
  for (const name of gone) {
    const r = await call($, s, l, 'DELETE', `?name=${encodeURIComponent(name)}`)
    if (r.ok || r.status === 400) delete next[name]
  }
  await $.store.set('pushed', next)
}

// Reads the phone's taps every 15 s while a pushed draft is on the page, one session at a time (the shared stamp).
const pull = async ($: EngineInterface, s: Sync, l: Link) => {
  if (Object.keys(await pushedOf($)).length === 0) return
  const now = await $.clock.now()
  if (now - Number((await $.store.get('pulledAt')) ?? 0) < PULL_MS - 500) return
  await $.store.set('pulledAt', now)
  const r = await call($, s, l, 'GET', '')
  if (!r.ok) return
  let rows: Row[] = []
  try {
    rows = ((JSON.parse(r.text) as { drafts?: Row[] }).drafts ?? []).filter(x => x.state === 'sent' || x.state === 'deleted')
  } catch {
    return
  }
  if (rows.length === 0) return
  const files = await listFiles($)
  if (files === null) return
  const next = { ...(await pushedOf($)) }
  let sent = 0
  let trashed = 0
  for (const row of rows) {
    const f = files.find(x => x.name === row.name)
    // saved again on the Mac after the tap: the next push reopens it on the page
    if (f && f.mtimeMs > row.actedAt) continue
    if (f) {
      const moved = row.state === 'sent' ? await moveToSent($, f) : await moveToTrash($, f)
      if (moved.exitCode !== 0) {
        // the row stays marked, so the next pull tries again
        warn($, s, `could not move ${f.name} after the phone's tap (${moved.stderr.trim().slice(0, 120) || `exit ${moved.exitCode}`}).`)
        continue
      }
      if (row.state === 'sent') sent++
      else trashed++
    }
    const done = await call($, s, l, 'DELETE', `?name=${encodeURIComponent(row.name)}`)
    if (done.ok) delete next[row.name]
  }
  await $.store.set('pushed', next)
  const parts = [sent > 0 && `${sent} marked sent`, trashed > 0 && `${trashed} moved to the Trash`].filter(Boolean)
  if (parts.length > 0) $.ui.toast(`From the phone: ${parts.join(', ')}`)
}

// A tick that finds the last one still running skips, so a slow network never stacks requests.
const tick = async ($: EngineInterface, s: Sync, kind: 'push' | 'pull') => {
  const l = s.link
  if (s.busy || l === null) return
  s.busy = true
  try {
    await (kind === 'push' ? push($, s, l) : pull($, s, l))
  } finally {
    s.busy = false
  }
}

// read every minute, so a session picks up a rotated token or a new link
const checkLink = async ($: EngineInterface, s: Sync) => {
  s.link = await readLink($, s)
}

const nudge = async ($: EngineInterface) => {
  if (await $.store.get('nudged')) return
  $.ui.toast('slack-drafts-mobile: run /slack-drafts-mobile to put your Slack drafts on your phone', { timeoutMs: 15_000 })
  await $.store.set('nudged', true)
}

// ── the Artifact page ──
// One page for every session: the first session that finds the user's "Slack Drafts" Artifact
// (pinned first) or makes one remembers it in the store, and every session syncs to that page.
// A session whose Claude account can't see the remembered page says so and keeps the drafts on
// the Mac, never picking or making another: that is how drafts used to land on a page in another
// account that the phone never opens. Calls go through the claude-artifacts connector, which
// replaced the built-in Artifact tools.
// Both sides only add rows: the Mac a row per save and a tombstone per draft it no longer
// holds, the page a tombstone `from: 'phone'` per Sent or delete tap. The page shows the
// newest row per draft and tidies the rest. Every row id carries the push time, so a push
// never meets a row that exists (a write to one needs its version).

const ART = 'mcp__claude-artifacts__'
const TITLE = 'Slack Drafts'
const ART_PULL_MS = 30_000
const LIST_MS = 5 * 60_000
const BATCH = 50
// a session that made the page and died mid-way frees the lock after this
const CREATE_LOCK_MS = 2 * 60_000

type Page = { url: string; slug: string }
type Answer = { deny?: string; isError?: boolean; text?: string }

const art = async ($: EngineInterface, name: string, args: Record<string, unknown>): Promise<Answer> => {
  const r = await $.tool.call({ tool: `${ART}${name}`, ...args }).catch((e: unknown) => ({ deny: e instanceof Error ? e.message : String(e) }))
  if (r.deny !== undefined) return { deny: r.deny }
  return { isError: 'isError' in r ? r.isError : undefined, text: 'text' in r ? r.text : undefined }
}
const bad = (r: Answer) => r.deny !== undefined || r.isError === true

type Listed = Page & { pinned: boolean; deleted: boolean }

// The account's own Slack Drafts pages, pinned first, else most recent first; null when this
// session can't list them (no connector, as on an account with Artifacts off, or a refused call).
const listPages = async ($: EngineInterface): Promise<Listed[] | null> => {
  const r = await art($, 'list_artifacts', { query: TITLE })
  if (bad(r)) return null
  type Listing = { title?: string; rel?: string; url?: string; slug?: string; pinned?: boolean; soft_deleted?: boolean }
  let rows: Listing[]
  try {
    rows = (JSON.parse(r.text ?? '') as { artifacts?: Listing[] }).artifacts ?? []
  } catch {
    return null
  }
  const found = rows.flatMap(a =>
    a.title === TITLE && a.rel === 'mine' && a.url && a.slug ? [{ url: a.url, slug: a.slug, pinned: a.pinned === true, deleted: a.soft_deleted === true }] : [],
  )
  return [...found.filter(f => f.pinned), ...found.filter(f => !f.pinned)]
}

// The page's HTML with slack-html.js inlined: publish_version takes one document.
const pageHtml = async ($: EngineInterface): Promise<string | null> => {
  const root = (await $.process.hookEnv().catch(() => ({}) as Record<string, string>)).CLAUDE_PLUGIN_ROOT
  if (!root) return null
  const [html, js] = await Promise.all([$.fs.read(`${root}/artifact/index.html`), $.fs.read(`${root}/app/public/slack-html.js`)]).catch(() => [null, null])
  if (typeof html !== 'string' || typeof js !== 'string') return null
  // a function, so a `$&` in the script isn't read as a replacement pattern
  return html.replace('<script src="slack-html.js"></script>', () => `<script>\n${js}\n</script>`)
}

// Publishes a new page with its database owner-only, pins it, and answers it; null when any step fails.
const makePage = async ($: EngineInterface, s: Sync): Promise<Page | null> => {
  const content = await pageHtml($)
  if (content === null) {
    warn($, s, "couldn't read the page's files from the plugin, so no Slack Drafts page was made. Run /slack-drafts-mobile.", 'make')
    return null
  }
  // a plain warning, not failed(): its page lookup would run inside the lock this holds
  const refused = (r: Answer) => bad(r) && (warn($, s, `couldn't make a Slack Drafts page (${(r.deny ?? r.text ?? 'no reason given').slice(0, 160)}).`, 'make'), true)
  const made = await art($, 'publish_version', { title: TITLE, content, icon: 'message' })
  if (refused(made)) return null
  const slug = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.exec(made.text ?? '')?.[0]
  const got = slug === undefined ? null : await art($, 'get_artifact', { slug })
  let page: (Page & { version: string }) | null = null
  try {
    const g = JSON.parse(got?.text ?? '') as { url?: string; version?: string }
    if (slug && g.url && g.version) page = { slug, url: g.url, version: g.version }
  } catch {
    // stays null
  }
  if (page === null) {
    warn($, s, 'made a Slack Drafts page but could not read it back. Run /slack-drafts-mobile.', 'make')
    return null
  }
  const declared = await art($, 'declare_capabilities', {
    slug: page.slug,
    base_version: page.version,
    capabilities: { db: { rules: [{ path: 'drafts', read: 'owner', write: 'owner' }] }, user: {} },
  })
  if (refused(declared)) return null
  const pinned = !bad(await art($, 'pin_artifact', { slug: page.slug }))
  warn($, s, `made a Slack Drafts page${pinned ? ' and pinned it' : ' (pin it on claude.ai to find it on the phone)'}: ${page.url}`, 'made')
  return { url: page.url, slug: page.slug }
}

// One session makes the page. mkdir is the lock, as it fails when the folder exists; the
// store can't be one, as this build ignores its ifVersion. A stale lock is taken over.
const makePageOnce = async ($: EngineInterface, s: Sync): Promise<Page | null> => {
  const lock = `${await dirOf($)}/.making-page`
  const claim = () => $.process.run(['mkdir', lock]).then(r => r.exitCode === 0, () => false)
  const release = () => $.process.run(['rmdir', lock]).catch(() => undefined)
  if (!(await claim())) {
    const held = await $.fs.stat(lock).catch(() => null)
    if (held === null) {
      warn($, s, `couldn't make ${lock}, so no Slack Drafts page was made.`, 'make')
      return null
    }
    if (Date.now() - held.mtimeMs < CREATE_LOCK_MS) return null
    await release()
    if (!(await claim())) return null
  }
  try {
    // another session may have made one since this one listed; a listing that fails now makes nothing
    const pages = await listPages($)
    if (pages === null) return null
    const made = pages.find(p => !p.deleted)
    return made ? { url: made.url, slug: made.slug } : await makePage($, s)
  } finally {
    await release()
  }
}

// The remembered page while this session's listing shows it; else, the first time or once it
// is deleted, the first listed page or a new one, remembered for every session. A listing that
// works but doesn't show the remembered page means another account: say so, sync nothing.
const findPage = async ($: EngineInterface, s: Sync) => {
  const pages = await listPages($)
  if (pages === null) return warn($, s, "this session can't list your Artifacts, so drafts stay on the Mac until one that can is open.", 'list')
  const kept = (await $.store.get('artifactPage')) as Page | undefined
  const seen = kept && pages.find(p => p.url === kept.url)
  if (kept && seen && !seen.deleted) {
    s.page = kept
    return
  }
  if (kept && !seen) {
    s.page = null
    return warn($, s, "this session's Claude account can't open your Slack Drafts page, so drafts stay on the Mac until a session that can is open. Run /slack-drafts-mobile to check it.", 'account')
  }
  const listed = pages.find(p => !p.deleted)
  const page = listed ? { url: listed.url, slug: listed.slug } : await makePageOnce($, s)
  if (page === null) return
  await $.store.set('artifactPage', page)
  s.page = page
}

const docId = (name: string, at: number) =>
  `${name.replace(/\.md$/, '').replace(/[^A-Za-z0-9_.~:@+-]/g, '_')}-${Math.round(at)}`

// A query of the page answers one JSON document per line inside a tag the connector adds.
// A tap is a row the page wrote: { name, deleted: true, sent, from: 'phone', savedAt }.
type Tap = { id: string; version: number; name: string; at: number; sent: boolean }
const tapsOf = (text: string): Tap[] =>
  text.split('\n').flatMap(line => {
    if (!line.startsWith('{')) return []
    try {
      const { id, version, data } = JSON.parse(line) as { id?: unknown; version?: unknown; data?: Record<string, unknown> }
      if (typeof id !== 'string' || typeof version !== 'number' || typeof data?.name !== 'string') return []
      if (data.from !== 'phone' || data.deleted !== true) return []
      return [{ id, version, name: data.name, at: Number(data.savedAt) || 0, sent: data.sent === true }]
    } catch {
      return []
    }
  })

// What this Mac put on each page: page url -> name -> the mtime it pushed. Kept per page, so a
// page it goes back to gets tombstones for exactly the drafts it put there, and shared (the store).
const syncedOf = async ($: EngineInterface) => ((await $.store.get('artifactSynced')) ?? {}) as Record<string, Record<string, number>>

// An answer that is no success: says why once, and drops a page that no longer opens so the next lookup runs now.
const failed = ($: EngineInterface, s: Sync, r: Answer) => {
  if (!bad(r)) return false
  const why = (r.deny ?? r.text ?? 'no reason given').slice(0, 160)
  // the connector's answer for a page this account can't open starts "not found" (a document's error is JSON with a code):
  // drop the page, and the next lookup, within 5 minutes, finds where drafts go now or says why
  if (/^(error: )?not found\b/i.test(why)) s.page = null
  warn($, s, `the phone page failed (${why}). Drafts stay on the Mac and sync once it answers.`, 'failed')
  return true
}

type Write = { op: 'set'; path: string; data: Record<string, unknown> } | { op: 'delete'; path: string; ifVersion: number }

// `handled`: taps acted on, deleted with this push so a draft restored from the Trash isn't moved again.
const pushPage = async ($: EngineInterface, s: Sync, page: Page, handled: Tap[] = []) => {
  const files = await listFiles($)
  if (files === null) return
  const synced = (await syncedOf($))[page.url] ?? {}
  const changed = files.filter(f => synced[f.name] !== f.mtimeMs)
  const gone = Object.keys(synced).filter(name => !files.some(f => f.name === name))
  if (changed.length === 0 && gone.length === 0 && handled.length === 0) return
  const now = Date.now()
  // each write with what it records once its batch lands, so a batch that keeps failing doesn't resend the ones before it
  const items: { write: Write; record: (n: Record<string, number>) => void }[] = []
  for (const f of changed) {
    const md = await $.fs.read(f.path).catch(() => null)
    if (md === null) continue
    const data = { name: f.name, md, savedAt: f.mtimeMs }
    items.push({ write: { op: 'set', path: `drafts/${docId(f.name, now)}`, data }, record: n => void (n[f.name] = f.mtimeMs) })
  }
  for (const name of gone) {
    const data = { name, deleted: true, savedAt: now }
    items.push({ write: { op: 'set', path: `drafts/${docId(name, now)}`, data }, record: n => void delete n[name] })
  }
  // last, so a tap the page tidied first can't hold up the drafts
  for (const t of handled) items.push({ write: { op: 'delete', path: `drafts/${t.id}`, ifVersion: t.version }, record: () => undefined })
  const done = { ...synced }
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH)
    const r = await art($, 'db_write', { slug: page.slug, ops: batch.map(x => x.write) })
    if (failed($, s, r)) break
    for (const x of batch) x.record(done)
  }
  await $.store.set('artifactSynced', { ...(await syncedOf($)), [page.url]: done })
}

// Reads the phone's taps every 30 s while this Mac has a draft on the page, one session at a time (the shared stamp).
const pullPage = async ($: EngineInterface, s: Sync, page: Page) => {
  if (Object.keys((await syncedOf($))[page.url] ?? {}).length === 0) return
  const now = await $.clock.now()
  // per page, so a session still on an older page doesn't hold up another's pulls
  const stamp = `artifactPulledAt:${page.url}`
  if (now - Number((await $.store.get(stamp)) ?? 0) < ART_PULL_MS - 500) return
  await $.store.set(stamp, now)
  const r = await art($, 'db_query', { slug: page.slug, collection: 'drafts', where: [{ field: 'from', op: '==', value: 'phone' }], limit: 1000 })
  if (failed($, s, r)) return
  const taps = tapsOf(r.text ?? '')
  const latest = new Map<string, Tap>()
  for (const t of taps) if (t.at >= (latest.get(t.name)?.at ?? -1)) latest.set(t.name, t)
  const files = await listFiles($)
  if (files === null) return
  // a draft saved again on the Mac after the tap stays, and its next push reopens it on the page
  const doomed = files.filter(f => (latest.get(f.name)?.at ?? -1) >= f.mtimeMs)
  const handled: Tap[] = []
  let sent = 0
  let trashed = 0
  for (const f of doomed) {
    const isSent = latest.get(f.name)?.sent === true
    const moved = isSent ? await moveToSent($, f) : await moveToTrash($, f)
    if (moved.exitCode !== 0) {
      warn($, s, `could not move ${f.name} after the phone's tap (${moved.stderr.trim().slice(0, 120) || `exit ${moved.exitCode}`}).`)
      continue
    }
    handled.push(...taps.filter(t => t.name === f.name))
    if (isSent) sent++
    else trashed++
  }
  const parts = [sent > 0 && `${sent} marked sent`, trashed > 0 && `${trashed} moved to the Trash`].filter(Boolean)
  if (parts.length === 0) return
  $.ui.toast(`From the phone: ${parts.join(', ')}`)
  // the moved files' tombstones tell the page to tidy the draft's rows away, and the handled taps go
  await pushPage($, s, page, handled)
}

const pageTick = async ($: EngineInterface, s: Sync, kind: 'push' | 'pull') => {
  const page = s.page
  if (s.busy || page === null) return
  s.busy = true
  try {
    await (kind === 'push' ? pushPage($, s, page) : pullPage($, s, page))
  } finally {
    s.busy = false
  }
}

export const register: Register = (on, options) => {
  const s: Sync = { link: null, page: null, busy: false, warned: new Set() }

  on('session.start', async ($, e, next) => {
    const ran = await next(e)
    // `auto` (no pick yet): a Vercel page set up before 0.3 (its link in the keychain) keeps syncing, as an update skips the options screen
    const page =
      options.page === 'artifact' || options.page === 'vercel' ? options.page : (await secret($, 'url').catch(() => '')) !== '' ? 'vercel' : 'artifact'
    if (page === 'vercel') {
      await checkLink($, s).catch(() => undefined)
      if (s.link === null) await nudge($)
      // set up later (or the token rotated): the next minute's check picks it up, no reload needed
      $.clock.every(LINK_MS, () => void checkLink($, s).catch(() => undefined))
      $.clock.every(PUSH_MS, () => void tick($, s, 'push').catch(() => undefined))
      $.clock.every(PULL_MS, () => void tick($, s, 'pull').catch(() => undefined))
      return ran
    }
    // on a timer: the listing goes over the network, and session.start holds the session's first turn
    $.clock.after(0, () => void findPage($, s).catch(() => undefined))
    $.clock.every(LIST_MS, () => void findPage($, s).catch(() => undefined))
    $.clock.every(PUSH_MS, () => void pageTick($, s, 'push').catch(() => undefined))
    $.clock.every(ART_PULL_MS, () => void pageTick($, s, 'pull').catch(() => undefined))
    return ran
  })
}
