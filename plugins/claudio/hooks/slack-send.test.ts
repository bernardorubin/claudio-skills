import { expect, test } from 'claude-code/testing'

import { sendOf } from './slack-send'

const CHANNELS = { C1: '#agents' }
const draft = (post: string, body: string, tag = '[Handerson Gomes](https://x.slack.com/team/U1), [Dmytro Konovalov](https://x.slack.com/team/U2)', extra = '') =>
  `---\npost_in: [somewhere](${post})\ntag: ${tag}\n${extra}---\n${body}`

test('sends only to a channel the project lists', () => {
  expect(sendOf(draft('https://x.slack.com/archives/C1', 'hi'), CHANNELS)).toEqual({ channel: 'C1', name: '#agents', text: 'hi', unknown: [] })
  expect(sendOf(draft('https://x.slack.com/archives/C2', 'hi'), CHANNELS)).toBeNull()
  expect(sendOf(draft('https://x.slack.com/archives/constructor', 'hi'), CHANNELS)).toBeNull()
  expect(sendOf(draft('https://x.slack.com/team/U1', 'hi'), CHANNELS)).toBeNull()
  expect(sendOf('no header', CHANNELS)).toBeNull()
  expect(sendOf(draft('https://x.slack.com/archives/C1', 'hi'), {})).toBeNull()
})

test('a message link posts in that thread, a reply link in its parent thread', () => {
  expect(sendOf(draft('https://x.slack.com/archives/C1/p1797983019372989', 'hi'), CHANNELS)?.thread).toBe('1797983019.372989')
  expect(sendOf(draft('https://x.slack.com/archives/C1/p1797983999000100?thread_ts=1797983019.372989&cid=C1', 'hi'), CHANNELS)?.thread).toBe('1797983019.372989')
})

test('tags each @name from the tag line, leaving code and emails alone', () => {
  const body = '@handerson and @dkonovalov: `@handerson` in `a.ts`, me@handerson.com\n```\n@handerson\n```'
  expect(sendOf(draft('https://x.slack.com/archives/C1', body), CHANNELS)?.text).toBe('<@U1> and <@U2>: `@handerson` in `a.ts`, me@handerson.com\n```\n@handerson\n```')
})

test('names the @names the tag line does not settle', () => {
  expect(sendOf(draft('https://x.slack.com/archives/C1', '@nick and @channel, see @handerson'), CHANNELS)?.unknown).toEqual(['@nick', '@channel'])
  const twoSams = '[Sam Park](https://x.slack.com/team/U1), [Sam Lee](https://x.slack.com/team/U2)'
  expect(sendOf(draft('https://x.slack.com/archives/C1', '@sam hi', twoSams), CHANNELS)?.unknown).toEqual(['@sam'])
})

test('refuses raw Slack codes, which the pane would not show', () => {
  expect(sendOf(draft('https://x.slack.com/archives/C1', 'hi <!channel> <@U9> <!-- x --> `<!here>` a < b'), CHANNELS)?.unknown).toEqual(['<!channel>', '<@U9>', '<!-- x -->'])
})

test('a draft with files to attach keeps the copy', () => {
  expect(sendOf(draft('https://x.slack.com/archives/C1', 'hi', '[A](https://x.slack.com/team/U1)', 'attach: ~/a.png\n'), CHANNELS)).toBeNull()
})
