// A draft the pane may post itself: one whose post_in links a channel the project lists in
// `slackSend` (work-status.json). Any other channel, a DM, or a draft with files to attach is null
// and keeps Copy for Slack.
import { draftHeader } from './board'
import { MENTION, splitDraft } from './slack-html'

export type Send = { channel: string; name: string; thread?: string; text: string; unknown: string[] }

const CHANNEL = /\/archives\/(\w+)(?:\/p(\d+)(\d{6}))?(?:\?(?:[^)\s]*&)?thread_ts=(\d+\.\d+))?/
const CODE_SPAN = /`([^`]+)`/
// <!channel>, <@U1>, <!-- a comment -->: Slack acts on them and the pane's Markdown can hide them
const RAW = /<[!@#][^>]*>/g
const PERSON = /\[([^\]]+)\]\([^)\s]*\/team\/(\w+)[^)\s]*\)/g

// "@handerson" and "@dkonovalov" both name one tagged person; two Sams name nobody.
const idOf = (handle: string, people: { name: string; id: string }[]) => {
  const h = handle.slice(1).toLowerCase()
  const hits = people.filter(({ name }) => {
    const words = name.toLowerCase().split(/\s+/)
    return words.includes(h) || words.join('.') === h || `${words[0]?.[0] ?? ''}${words.at(-1) ?? ''}` === h
  })
  return hits.length === 1 ? hits[0]?.id : undefined
}

export const sendOf = (md: string, channels: Record<string, string>): Send | null => {
  const header = draftHeader(md)
  const [, channel = '', secs, micros, parent] = CHANNEL.exec(header.post_in ?? '') ?? []
  const { body, attachments } = splitDraft(md)
  const name = Object.hasOwn(channels, channel) ? channels[channel] : undefined
  if (name === undefined || attachments.length > 0) return null
  const people = [...(header.tag ?? '').matchAll(PERSON)].map(m => ({ name: m[1] ?? '', id: m[2] ?? '' }))
  const unknown: string[] = []
  const tag = (at: string) => {
    const id = idOf(at, people)
    if (id === undefined) unknown.push(at)
    return id === undefined ? at : `<@${id}>`
  }
  let inCode = false
  const text = body
    .trim()
    .split(/\r?\n/)
    .map(line => {
      const fence = line.trimStart().startsWith('```')
      if (fence) inCode = !inCode
      if (inCode || fence) return line
      return line
        .split(CODE_SPAN)
        .map((part, i) => {
          if (i % 2) return `\`${part}\``
          unknown.push(...(part.match(RAW) ?? []))
          return part.split(MENTION).map((bit, k) => (k % 2 ? tag(bit) : bit)).join('')
        })
        .join('')
    })
    .join('\n')
  const thread = parent ?? (secs === undefined ? undefined : `${secs}.${micros}`)
  return { channel, name, ...(thread === undefined ? {} : { thread }), text, unknown }
}
