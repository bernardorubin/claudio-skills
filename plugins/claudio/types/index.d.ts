export type Draft = { name: string; path: string; mtimeMs: number; text: string }

// A pose the pet holds for a few seconds: a new session, a finished turn, a failed tool.
export type Flash = 'greeting' | 'done' | 'error'

export type UsageSnap = {
  context: { tokens?: number; window: number; percent?: number }
  fiveHour: { kind: string; percentUsed: number; resetsAt?: string } | null
  now: number
}

declare module 'claude-code' {
  interface PluginState {
    'claudio': { drafts: Draft[]; snap: UsageSnap | null; blocked: string | null; tick: number; tool: string | null; plays: number; skill: string | null; outdated: string | null; command: string | null; flash: Flash | null; compacting: boolean; typing: boolean; endedAt: number }
  }
}
