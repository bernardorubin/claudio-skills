// The band's pet, whose mood follows the session: the desktop draws Mascot Studio's Claude mascot, the terminal a text sprite. Its hooks live in register.tsx.

import type { Flash } from '../types'

export type Mood = 'working' | 'waiting' | 'blocked'
export type Sport = 'basketball' | 'soccer' | 'weights' | 'jumprope'
// What a running claudio skill looks like the pet is doing between its tools.
export type Signature = 'sail' | 'wrap' | 'snip' | 'launch' | 'sleuth' | 'mark' | 'sort' | 'stash'
export type Activity = 'think' | 'read' | 'search' | 'write' | 'build' | 'juggle' | 'browse' | 'send' | 'plan' | 'cast' | Sport | Signature
// size grows with the context window's fill; tired when the 5-hour window runs low
// angry: on your turn while a newer claudio is published
export type Look = { size: 0 | 1 | 2; tired: boolean; activity: Activity; angry?: boolean }

export const moodOf = (blocked: boolean, isWorking: boolean): Mood =>
  blocked ? 'blocked' : isWorking ? 'working' : 'waiting'

// With no tool running the pet thinks or plays a sport, the next one after each tool ends.
const PLAY: Activity[] = ['think', 'basketball', 'soccer', 'weights', 'jumprope']

// What the running tool looks like the pet is doing.
export const activityOf = (tool: string | null, plays = 0): Activity =>
  tool === null
    ? (PLAY[plays % PLAY.length] ?? 'think')
    : /^(Read|Grep|Glob|LS|NotebookRead)$/.test(tool)
      ? 'read'
      : /^(WebFetch|WebSearch|ToolSearch)$/.test(tool)
        ? 'search'
        : /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)
          ? 'write'
          : /^(TodoWrite|Task(Create|Update|List|Get))$|update_plan/.test(tool)
            ? 'plan'
            : /^(Agent|Task|Workflow|SendMessage)$|start_session/.test(tool)
              ? 'juggle'
              : tool === 'Skill'
                ? 'cast'
                : /Browser|chrome|computer|Simulator|playwright/i.test(tool)
                  ? 'browse'
                  : /slack|gmail|send|reply|forward|draft|Notification/i.test(tool)
                    ? 'send'
                    : 'build'

// shipit sails, wrap-session wraps a gift, cut-release cuts a ribbon, promote-to-prod launches a rocket
const SIGNATURES = new Map<string, Signature>([
  ['shipit', 'sail'],
  ['wrap-session', 'wrap'],
  ['cut-release', 'snip'],
  ['promote-to-prod', 'launch'],
  ['investigate', 'sleuth'],
  ['pr-review', 'mark'],
  ['review-cycle', 'mark'],
  ['slack-triage', 'sort'],
  ['inbox-triage', 'sort'],
  ['figma-triage', 'sort'],
  ['vercel-triage', 'sort'],
  ['super-triage', 'sort'],
  ['save-to-vault', 'stash'],
  ['save-session-to-worklog', 'stash'],
])

// A claudio skill's signature, or null for one without (it keeps the usual play).
export const signatureOf = (skill: string) => SIGNATURES.get(skill.replace(/^claudio:/, '')) ?? null

// The same thresholds the band turns orange at: context 60% (red 85%), 5-hour 75% used.
// A running skill's signature takes the place of play between its tools.
export const lookOf = (ctxPct: number, fiveUsed: number, tool: string | null, plays = 0, signature: Signature | null = null): Look => ({
  size: ctxPct >= 85 ? 2 : ctxPct >= 60 ? 1 : 0,
  tired: fiveUsed >= 75,
  activity: tool === null && signature !== null ? signature : activityOf(tool, plays),
})

const BODY: Record<Mood, string> = { working: '#88c0d0', waiting: '#a3be8c', blocked: '#d08770' }
const CAPTION: Record<Mood, string> = { working: 'Working', waiting: 'Your turn', blocked: 'Needs you' }

// On your turn with a filling context window, the pet suggests making room.
export const captionOf = (mood: Mood, ctxPct: number) =>
  mood === 'waiting' && ctxPct >= 60 ? `Context ${ctxPct}% full: try /compact or /clear` : CAPTION[mood]

const ANGRY = '#bf616a'
export const petColor = (mood: Mood, angry = false) => (angry && mood === 'waiting' ? ANGRY : BODY[mood])

// The desktop draws Mascot Studio's Claude mascot: one animated SVG per pose in ./mascot,
// read by register.tsx (credits and reuse status in ./mascot/NOTICE.md).
export type Mascot =
  | 'idle'
  | 'thinking'
  | 'using-tool'
  | 'directing-helpers'
  | 'reading'
  | 'writing'
  | 'running-commands'
  | 'searching-web'
  | 'searching-code'
  | 'testing'
  | 'committing'
  | 'waiting-for-you'
  | 'error'
  | 'compacting'
  | 'context-nearly-full'
  | 'plan-progress'
  | 'typing'
  | 'greeting'
  | 'asleep'
  | 'done'
  | 'thinking-wizard-hat'
  | 'gag-deploy'
  | 'gag-coffee'
  | 'gag-prompt'

export type MascotInput = {
  mood: Mood
  // the terminal pet's look, which already holds the tool's activity, the skill's signature and the thresholds
  look: Look
  tool: string | null
  // the running Bash command, which tells a commit or a test run from other commands
  command: string | null
  compacting: boolean
  typing: boolean
  flash: Flash | null
  asleep: boolean
}

const BASH_POSES: [RegExp, Mascot][] = [
  [/\bgit\s+(commit|push)\b/, 'committing'],
  [/\b(test|vitest|jest|pytest)\b/, 'testing'],
]

// The terminal pet's activity as a pose: a tool's, or between tools play or a claudio skill's scene.
const POSES: Record<Activity, Mascot> = {
  think: 'thinking',
  basketball: 'thinking',
  soccer: 'thinking',
  weights: 'thinking',
  jumprope: 'thinking',
  build: 'using-tool',
  send: 'using-tool',
  read: 'reading',
  search: 'searching-web',
  browse: 'searching-web',
  write: 'writing',
  juggle: 'directing-helpers',
  plan: 'plan-progress',
  cast: 'thinking-wizard-hat',
  launch: 'gag-deploy',
  snip: 'gag-deploy',
  sleuth: 'gag-prompt',
  sail: 'thinking-wizard-hat',
  wrap: 'thinking-wizard-hat',
  mark: 'thinking-wizard-hat',
  sort: 'thinking-wizard-hat',
  stash: 'thinking-wizard-hat',
}

export const mascotOf = (m: MascotInput): Mascot => {
  if (m.compacting) return 'compacting'
  if (m.mood === 'blocked') return 'waiting-for-you'
  if (m.mood === 'working') {
    if (m.flash === 'error') return 'error'
    if (m.tool === 'Bash') return BASH_POSES.find(([re]) => re.test(m.command ?? ''))?.[1] ?? 'running-commands'
    if (m.tool !== null && /^(Grep|Glob|LS)$/.test(m.tool)) return 'searching-code'
    return POSES[m.look.activity]
  }
  if (m.typing) return 'typing'
  if (m.flash === 'greeting' || m.flash === 'done') return m.flash
  if (m.look.size > 0) return 'context-nearly-full'
  if (m.look.tired) return 'gag-coffee'
  return m.asleep ? 'asleep' : 'idle'
}

// Their frames are 240×220 with the body in the bottom half; this box holds every pose
// used here (a launching rocket leaves through its top), so the character reads at band size.
const CROP = { x: -10, y: 0, w: 232, h: 172 }
const MASCOT_H = 36
export const mascotPx = { width: Math.round((MASCOT_H * CROP.w) / CROP.h), height: MASCOT_H }

// The artwork stays as published: only the root's viewBox and fixed size change, and the CSS
// drops its `[data-state]` selector part, since the band's Svg strips that attribute and no
// rule would match, leaving every frame drawn at once and nothing animating.
export const mascotSvg = (raw: string) =>
  raw.replace(/\.cm-root\[data-state="[^"]*"\]/g, '.cm-root').replace(/<svg\b[^>]*>/, tag =>
    tag.replace(/\sviewBox="[^"]*"/, ` viewBox="${CROP.x} ${CROP.y} ${CROP.w} ${CROP.h}"`).replace(/\s(width|height)="[^"]*"/g, ''),
  )

// The terminal has no Svg: one row of text, stepped by a clock tick.
export const petFrame = (mood: Mood, look: Look, tick: number) => {
  const pad = ' '.repeat(look.size)
  const eye = look.tired ? '=' : mood === 'blocked' ? '°' : '•'
  const mouth = mood === 'blocked' ? 'o' : mood === 'waiting' ? '‿' : '_'
  const face = (left = '', right = '') => `(${pad}${left}${eye}${mouth}${eye}${right}${pad})`
  const t = look.tired ? Math.floor(tick / 2) : tick
  const pick = (frames: string[]) => frames[t % frames.length]

  if (mood === 'blocked') return pick([`${face()}!`, `${face()} `])
  if (mood === 'waiting') {
    if (look.angry) return pick([`(${pad}ò‸ó${pad})💢`, `(${pad}ò‸ó${pad})  `])
    if (look.tired) return pick([`${face()}z`, `${face()}Z`])
    return pick([...Array<string>(7).fill(`${face()} `), `(${pad}-‿-${pad}) `])
  }
  switch (look.activity) {
    case 'think':
      return pick([`${face()}.  `, `${face()}.. `, `${face()}...`])
    case 'read':
      return pick([`${face(' ')}📖`, `${face('', ' ')}📖`])
    case 'search':
      return pick([`${face(' ')}🔍`, `${face('', ' ')}🔍`])
    case 'write':
      return pick([`${face()}✎ `, `${face()} ✎`])
    case 'build':
      return pick([`${face()}⚒ `, `${face()} ⚒`])
    case 'juggle':
      return pick([`${face()}·°·`, `${face()}°·°`])
    case 'browse':
      return pick([`${face(' ')}💻`, `${face('', ' ')}💻`])
    case 'send':
      return pick([`${face()}✈ `, `${face()} ✈`])
    case 'plan':
      return pick([`${face()}☐ `, `${face()}☑ `])
    case 'cast':
      return pick([`${face()}✨ `, `${face()} ✨`])
    case 'basketball':
      return pick([`${face()}🏀 `, `${face()} 🏀`])
    case 'soccer':
      return pick([`${face()}⚽ `, `${face()} ⚽`])
    case 'weights':
      return pick([`ᕦ${face()}ᕤ`, ` ${face()} `])
    case 'jumprope':
      return pick([`~${face()}~`, `_${face()}_`])
    case 'sail':
      return pick([`${face()}🚢 `, `${face()} 🚢`])
    case 'wrap':
      return pick([`${face()}📦`, `${face()}🎁`])
    case 'snip':
      return pick([`${face()}✂ `, `${face()} ✂`])
    case 'launch':
      return pick([`${face()}🚀 `, `${face()} 🚀`])
    case 'sleuth':
      return pick([`${face(' ')}🔎`, `${face('', ' ')}🔎`])
    case 'mark':
      return pick([`${face()}✓ `, `${face()}✓✓`])
    case 'sort':
      return pick([`${face()}✉ `, `${face()}📥`])
    case 'stash':
      return pick([`${face()}📜`, `${face()}🔒`])
  }
}
