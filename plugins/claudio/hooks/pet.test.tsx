import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { activityOf, captionOf, lookOf, mascotOf, mascotPx, mascotSvg, moodOf, petFrame, signatureOf } from './pet'
import type { MascotInput } from './pet'

const BAND = (isWorking: boolean) => ({
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking, maxRows: 10, bodyColumns: 160, scroll: { offset: 0, bodyRows: 10 }, view: {} },
})

const FRESH = lookOf(10, 10, null)

type PoseCase = Partial<Omit<MascotInput, 'look'>> & { ctx?: number; five?: number; skill?: string }
const POSE = ({ ctx = 10, five = 10, skill, ...m }: PoseCase): MascotInput => {
  const tool = m.tool ?? null
  const signature = skill === undefined ? null : signatureOf(skill)
  return { mood: 'waiting', command: null, compacting: false, typing: false, flash: null, asleep: false, ...m, tool, look: lookOf(ctx, five, tool, 0, signature) }
}

// The mascot folder as the engine reads it: each pose a tiny SVG that names itself.
const mascotFiles = (on: On) => {
  on('fs.read', ($, e) => {
    const pose = /\/hooks\/mascot\/(.+)\.svg$/.exec(e.path)?.[1]
    return { value: pose === undefined ? '{}' : `<svg viewBox="-20 -40 240 220" width="240" height="220" data-state="${pose}"></svg>` }
  })
}

test('mood, frames and pose', async () => {
  expect(moodOf(true, true)).toBe('blocked')
  expect(moodOf(false, true)).toBe('working')
  expect(moodOf(false, false)).toBe('waiting')
  expect(petFrame('working', FRESH, 0)).not.toBe(petFrame('working', FRESH, 1))
  expect(petFrame('waiting', FRESH, 7)).toBe('(-‿-) ')
  expect(mascotOf(POSE({ mood: 'blocked' }))).toBe('waiting-for-you')
  expect(mascotOf(POSE({ mood: 'working' }))).toBe('thinking')
  expect(mascotOf(POSE({ mood: 'waiting' }))).toBe('idle')
})

test('the terminal pet grows with the context, tires near the 5-hour limit, and picks a prop by tool', async () => {
  expect([0, 60, 85].map(pct => lookOf(pct, 0, null).size)).toEqual([0, 1, 2])
  expect(petFrame('waiting', lookOf(90, 0, null), 0)).toBe('(  •‿•  ) ')

  const tired = lookOf(10, 80, null)
  expect(tired.tired).toBe(true)
  expect(petFrame('working', tired, 0)).toBe(petFrame('working', tired, 1)) // half speed

  expect(['Read', 'Grep', 'Edit', 'Bash', 'mcp__x__y'].map(activityOf)).toEqual(['read', 'read', 'write', 'build', 'build'])
  expect(petFrame('working', lookOf(10, 10, 'Read'), 0)).toContain('📖')
})

test('the terminal pet plays a different sport between tools', async () => {
  expect([0, 1, 2, 3, 4, 5].map(n => activityOf(null, n))).toEqual(['think', 'basketball', 'soccer', 'weights', 'jumprope', 'think'])
  expect(activityOf('WebSearch')).toBe('search')
  const tools = ['Agent', 'mcp__Claude_Browser__navigate', 'mcp__slack__slack_send_message', 'TodoWrite', 'Skill', 'Bash']
  expect(tools.map(t => activityOf(t))).toEqual(['juggle', 'browse', 'send', 'plan', 'cast', 'build'])
  for (const tool of tools.slice(0, 5)) {
    const look = lookOf(10, 10, tool)
    expect(petFrame('working', look, 0)).not.toBe(petFrame('working', look, 1))
  }
  for (const n of [1, 2, 3, 4]) {
    const look = lookOf(10, 10, null, n)
    expect(petFrame('working', look, 0)).not.toBe(petFrame('working', look, 1))
  }
})

const SIGNATURES = ['sail', 'wrap', 'snip', 'launch', 'sleuth', 'mark', 'sort', 'stash'] as const

test('a claudio skill with a signature shows it in the terminal between tools', async () => {
  expect(['shipit', 'claudio:wrap-session', 'investigate', 'superpowers:brainstorming', 'constructor'].map(signatureOf)).toEqual([
    'sail',
    'wrap',
    'sleuth',
    null,
    null,
  ])
  expect(lookOf(10, 10, null, 3, 'sail').activity).toBe('sail')
  expect(lookOf(10, 10, 'Read', 3, 'sail').activity).toBe('read')
  for (const sig of SIGNATURES) {
    const look = lookOf(10, 10, null, 0, sig)
    expect(petFrame('working', look, 0)).not.toBe(petFrame('working', look, 1))
  }
})

test('each tool, command and skill picks its pose, in priority order', async () => {
  const working = (tool: string | null, command: string | null = null, skill?: string) =>
    mascotOf(POSE({ mood: 'working', tool, command, skill }))
  const tools = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'WebSearch', 'mcp__Claude_Browser__navigate', 'Agent', 'TodoWrite', 'Skill', 'mcp__x__y']
  expect(tools.map(t => working(t))).toEqual([
    'reading',
    'searching-code',
    'searching-code',
    'writing',
    'writing',
    'searching-web',
    'searching-web',
    'directing-helpers',
    'plan-progress',
    'thinking-wizard-hat',
    'using-tool',
  ])
  expect(working('Bash', 'git commit -m "x"')).toBe('committing')
  expect(working('Bash', 'git push -u origin feat')).toBe('committing')
  expect(working('Bash', 'pnpm test')).toBe('testing')
  expect(working('Bash', 'claude plugin test .')).toBe('testing')
  expect(working('Bash', 'ls tests/')).toBe('running-commands')
  expect(working('Bash')).toBe('running-commands')
  expect(working(null, null, 'claudio:promote-to-prod')).toBe('gag-deploy')
  expect(working(null, null, 'investigate')).toBe('gag-prompt')
  expect(working(null, null, 'shipit')).toBe('thinking-wizard-hat')
  expect(working(null, null, 'superpowers:brainstorming')).toBe('thinking')
  expect(working('Read', null, 'shipit')).toBe('reading')

  // compacting beats everything, a waiting question beats work, a failed tool shows while its flash lasts
  expect(mascotOf(POSE({ mood: 'blocked', compacting: true }))).toBe('compacting')
  expect(mascotOf(POSE({ mood: 'blocked', tool: 'Read' }))).toBe('waiting-for-you')
  expect(mascotOf(POSE({ mood: 'working', tool: 'Read', flash: 'error' }))).toBe('error')
  // your turn: typing, then a greeting or done, then the session's numbers, then sleep
  expect(mascotOf(POSE({ typing: true, flash: 'done', ctx: 90 }))).toBe('typing')
  expect(mascotOf(POSE({ flash: 'done', ctx: 90 }))).toBe('done')
  expect(mascotOf(POSE({ flash: 'greeting' }))).toBe('greeting')
  expect(mascotOf(POSE({ flash: 'error' }))).toBe('idle')
  expect(mascotOf(POSE({ ctx: 60, five: 80 }))).toBe('context-nearly-full')
  expect(mascotOf(POSE({ five: 75, asleep: true }))).toBe('gag-coffee')
  expect(mascotOf(POSE({ asleep: true }))).toBe('asleep')
})

test('crops the frame to the character and leaves the artwork alone', async () => {
  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-20 -40 240 220" width="240" height="220" class="cm-root" data-state="idle"><style>.cm-root[data-state="idle"] .cm-frame-0 { animation: a 1s; }</style><rect x="0" y="0" width="10" height="10"/></svg>'
  const out = mascotSvg(raw)
  expect(out).toContain('viewBox="-10 0 232 172"')
  expect(out).not.toContain('width="240"')
  // the band's Svg strips data-state, so the rules must not depend on it
  expect(out).toContain('<style>.cm-root .cm-frame-0 { animation: a 1s; }</style><rect x="0" y="0" width="10" height="10"/>')
  expect(mascotPx).toEqual({ width: 49, height: 36 })
})

// The desktop band's pose, by the data-state its SVG names.
const poseOf = async ($: Engine, isWorking: boolean) => {
  const band = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...BAND(isWorking) })
  const svg = await band.find({ type: 'Svg' })
  await band.unmount()
  return /data-state="([^"]+)"/.exec(String(svg?.props.source))?.[1]
}

const startBand = async ($: Engine, on: On) => {
  on('env.get', () => ({ value: '/Users/test' }))
  on('fs.list', () => ({ value: [] }))
  on('store.get', () => ({ value: true }))
  on('session.start', () => ({ cwd: '/Users/test' }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine" />
  })
  await $.session.start({ cwd: '/Users/test', surface: 'desktop', isInteractive: true })
}

test('greets, shows a skill between its tools until the turn ends, then done', { options: { pet: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mascotFiles(on)
  on('skill.prompt', ($, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  await startBand($, on)

  expect(await poseOf($, false)).toBe('greeting')
  await clock.advance(5_000)
  expect(await poseOf($, false)).toBe('idle')
  expect(await poseOf($, true)).toBe('thinking')
  await $.skill.prompt({ skill: 'claudio:promote-to-prod', text: 'Promote it.' })
  expect(await poseOf($, true)).toBe('gag-deploy')
  // a helper skill it loads keeps the rocket; a subagent's turn ending leaves it
  await $.skill.prompt({ skill: 'superpowers:brainstorming', text: 'Ask first.' })
  await $.turn.complete({ answer: '', durationMs: 0, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' })
  expect(await poseOf($, true)).toBe('gag-deploy')
  // the main turn's ending clears it and shows done for five seconds
  await $.turn.complete({ answer: '', durationMs: 0, isAborted: false, turnId: 't1', reason: 'answer' })
  expect(await poseOf($, true)).toBe('thinking')
  expect(await poseOf($, false)).toBe('done')
  await clock.advance(5_000)
  expect(await poseOf($, false)).toBe('idle')
  // an interrupted turn ends without the celebration
  await $.turn.complete({ answer: '', durationMs: 0, isAborted: true, turnId: 't2', reason: 'aborted' })
  expect(await poseOf($, false)).toBe('idle')
})

// its own test: an hour on the mock clock fires every tick on the way, which takes a while
test('falls asleep an hour after the turn ended', { options: { pet: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mascotFiles(on)
  // the usage snapshot's minute tick is what redraws the band into sleep
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 1_000, window: 100_000, percent: 1 }, rateLimits: [] } }))
  on('turn.complete', () => ({ text: '' }))
  await startBand($, on)
  await clock.advance(60_000)
  await $.turn.complete({ answer: '', durationMs: 0, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(3_600_000 - 60_000)
  expect(await poseOf($, false)).toBe('idle')
  await clock.advance(120_000)
  expect(await poseOf($, false)).toBe('asleep')
})

test('acts out the running command, and flashes an error when a tool fails', { options: { pet: true } }, async ($, on) => {
  const clock = mock.clock(on)
  mascotFiles(on)
  // the commit is answered only when this promise settles, so the band is read meanwhile
  let finish: () => void = () => undefined
  let reached: () => void = () => undefined
  const running = new Promise<void>(r => (reached = r))
  on('tool.call', ($, e) => {
    if (e.tool === 'Bash' && e.command.startsWith('git commit')) {
      reached()
      return new Promise(resolve => (finish = () => resolve({ result: { text: 'ok' } })))
    }
    return e.tool === 'Bash' && e.command === 'false' ? { result: { text: 'exit 1' }, isError: true } : { result: { text: 'ok' } }
  })
  await startBand($, on)
  await clock.advance(5_000)

  const call = $.tool.call({ tool: 'Bash', command: 'git commit -m "x"\necho done' })
  await running
  expect(await poseOf($, true)).toBe('committing')
  finish()
  await call
  expect(await poseOf($, true)).toBe('thinking')
  // a subagent's failed tool stays off the main band
  await $.tool.call({ tool: 'Bash', command: 'false', agentId: 'a1' })
  expect(await poseOf($, true)).toBe('thinking')
  await $.tool.call({ tool: 'Bash', command: 'false' })
  expect(await poseOf($, true)).toBe('error')
  await clock.advance(3_000)
  expect(await poseOf($, true)).toBe('thinking')
})

test('suggests /compact or /clear on your turn once the context fills', async () => {
  expect(captionOf('waiting', 59)).toBe('Your turn')
  expect(captionOf('waiting', 72)).toBe('Context 72% full: try /compact or /clear')
  expect(captionOf('working', 90)).toBe('Working')
})

test('shows working, your turn, and needs you while a question or a permission dialog waits', { options: { pet: true } }, async ($, on) => {
  mock.clock(on)
  // the question is answered only when this promise settles, so the band is read meanwhile
  let answer: () => void = () => undefined
  let reached: () => void = () => undefined
  const asked = new Promise<void>(r => (reached = r))
  on('tool.call', ($, e) => {
    if (e.tool !== 'AskUserQuestion') return { result: { text: 'ok' } }
    reached()
    return new Promise(resolve => (answer = () => resolve({ result: { text: 'picked a' } })))
  })
  on('classic.PermissionRequest', () => ({}))
  on('fs.read', () => ({ value: '{}' }))
  await startBand($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const working = await $.ui.mount({ plugin: 'claudio', surface, ...BAND(true) })
    expect(await working.find({ type: 'Text', text: 'Working' })).toBeDefined()
    await working.unmount()

    const idle = await $.ui.mount({ plugin: 'claudio', surface, ...BAND(false) })
    expect(await idle.find({ type: 'Text', text: 'Your turn' })).toBeDefined()
    // no mascot files here, so the desktop draws the text sprite instead of nothing
    expect(await idle.find({ type: 'Svg' })).toBeUndefined()
    await idle.unmount()
  }

  const call = $.tool.call({ tool: 'AskUserQuestion', questions: [] })
  await asked
  for (const surface of ['terminal', 'desktop'] as const) {
    const asking = await $.ui.mount({ plugin: 'claudio', surface, ...BAND(true) })
    expect(await asking.find({ type: 'Text', text: 'Needs you' })).toBeDefined()
    await asking.unmount()
  }
  answer()
  await call

  const after = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...BAND(true) })
  expect(await after.find({ type: 'Text', text: 'Working' })).toBeDefined()
  await after.unmount()

  // a permission dialog blocks until that tool's call resolves
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } })
  const dialog = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...BAND(true) })
  expect(await dialog.find({ type: 'Text', text: 'Needs you' })).toBeDefined()
  await dialog.unmount()
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  const ran = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...BAND(true) })
  expect(await ran.find({ type: 'Text', text: 'Working' })).toBeDefined()
  await ran.unmount()
})

test('points at the Pet option once while it is off', async ($, on) => {
  mock.store(on)
  const toasts: string[] = []
  on('env.get', () => ({ value: '/Users/test' }))
  on('fs.list', () => ({ value: [] }))
  on('fs.read', () => ({ value: '{}' }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('ui.toast', ($, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.start', () => ({ cwd: '/Users/test' }))

  const start = () => $.session.start({ cwd: '/Users/test', surface: 'terminal', isInteractive: true })
  await start()
  await start()
  expect(toasts.filter(t => t.includes('Pet option')).length).toBe(1)
})

test('on a narrow band past 60% context, the pet stays with the short caption', { options: { pet: true, usageBars: true } }, async ($, on) => {
  mock.clock(on)
  mascotFiles(on)
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 720_000, window: 1_000_000, percent: 72 }, rateLimits: [] },
  }))
  await startBand($, on)
  const narrow = { ...BAND(false), props: { ...BAND(false).props, bodyColumns: 100 } }
  const band = await $.ui.mount({ plugin: 'claudio', surface: 'desktop', ...narrow })
  expect(await band.find({ type: 'Text', text: 'Your turn' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: 'Context 72% full: try /compact or /clear' })).toBeUndefined()
  // the usage meters are Svgs too; the pet is the one with the mascot's alt text
  const svgs = await band.findAll({ type: 'Svg' })
  expect(svgs.some(svg => String(svg.props.alt).startsWith('Claude mascot'))).toBe(true)
  await band.unmount()
})

test('reads the context with the usage bars off, and draws the hint', { options: { pet: true } }, async ($, on) => {
  mock.clock(on)
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 720_000, window: 1_000_000, percent: 72 }, rateLimits: [] },
  }))
  on('fs.read', () => ({ value: '{}' }))
  await startBand($, on)

  for (const surface of ['terminal', 'desktop'] as const) {
    const band = await $.ui.mount({ plugin: 'claudio', surface, ...BAND(false) })
    expect(await band.find({ type: 'Text', text: 'Context 72% full: try /compact or /clear' })).toBeDefined()
    expect(await band.find({ type: 'Text', text: '5-hour limit' })).toBeUndefined() // no usage bars
    await band.unmount()
  }
})
