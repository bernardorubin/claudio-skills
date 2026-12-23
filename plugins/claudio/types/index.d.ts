// A project's `slackSend` setting: the channels (ID to name) the drafts pane may post to on the user's
// press, and the Slack MCP server it posts through, as /mcp lists it.
export type SlackSend = { mcp: string; channels: Record<string, string> }

export type Draft = { name: string; path: string; mtimeMs: number; text: string }

// A pose the pet holds for a few seconds: a new session, a finished turn, a failed tool.
export type Flash = 'greeting' | 'done' | 'error'

// The /work-status pane's view of the project's tracker and GitHub, refetched every few minutes.
export type BoardIssue = { key: string; summary: string; status: string; assignee: string | null; blockedBy: string[]; updated: number; url: string }
export type BoardPr = { repo: string; number: number; title: string; url: string; isDraft: boolean; updated: number; ticket: string | null }
export type BoardSnap = {
  inProgress: BoardIssue[]
  toDo: BoardIssue[]
  blocked: BoardIssue[]
  handedOff: BoardIssue[]
  prs: BoardPr[]
  // the tracker the tickets come from ("Jira", "Linear"), null when the project has none, and why it failed
  trackerName: string | null
  trackerError: string | null
  githubError: string | null
  // the project's tracker board (the Jira board, a Linear team), opened by the pane's Open board button
  boardUrl: string | null
  // what the Open button calls it: "Jira Web Board", "Linear board"
  boardName: string | null
  // the project's Slack workspace (part of its host, like "acme") and the people it always lists
  slackWorkspace: string | null
  people: string[]
  // false until the folder has an entry in work-status.json; the pane then offers /work-status-setup
  configured: boolean
  // the GitHub owners the PRs came from (set, or read from the folder's git remotes)
  owners: string[]
  at: number
}
// Someone the user messaged, for the pane's person pickers, newest first.
export type RecentPerson = { name: string; at: number; workspace?: string }

// A sent Slack draft still waiting on a reply; Dismiss, /handle-slack or /slack-triage drops it once
// answered. `what` is the message's first line, `text` the whole message; `whereUrl` is the thread, or
// for a DM the person's profile.
export type WaitingRow = { id: string; who: string; what: string; text: string; where: string; whereUrl: string; since: number }

export type UsageSnap = {
  context: { tokens?: number; window: number; percent?: number }
  fiveHour: { kind: string; percentUsed: number; resetsAt?: string } | null
  now: number
}

declare module 'claude-code' {
  interface PluginState {
    'claudio': { drafts: Draft[]; draftScope: string; allDrafts: boolean; slackSend: SlackSend | null; snap: UsageSnap | null; blocked: string | null; tick: number; tool: string | null; plays: number; skill: string | null; outdated: string | null; command: string | null; flash: Flash | null; compacting: boolean; typing: boolean; endedAt: number; board: BoardSnap | null; waiting: WaitingRow[]; folded: string[]; tab: string; expanded: string[]; people: RecentPerson[]; picks: number; waitingError: string | null }
  }
}
