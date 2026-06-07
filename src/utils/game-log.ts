export type LogKind = 'history' | 'debug'

export interface LogEntry {
  seq: number
  turn: number
  kind: LogKind
  text: string
  color?: number   // agent colour (e.g. faction) for player-facing rendering; undefined = neutral
}

type Listener = (entry: LogEntry) => void

/** True only in development builds. Statically replaced by Vite, so anything guarded
 *  by it is dead-code-eliminated from production bundles. */
export const DEBUG: boolean = import.meta.env.DEV

/**
 * A tiny, framework-free event log shared by the whole game. `history()` records
 * player-facing events that ship in production; `debug()` records developer
 * diagnostics that are compiled out of production builds.
 *
 * The UI (UIOverlayScene's console) subscribes to render entries; game logic and
 * scenes just call `gameLog.history(...)` / `gameLog.debug(...)`.
 */
class GameLog {
  private entries: LogEntry[] = []
  private listeners = new Set<Listener>()
  private clearListeners = new Set<() => void>()
  private seq = 0
  private readonly cap = 1000

  /** Stamps entries with the current turn; wired up by GameState. */
  getTurn: () => number = () => 0

  /** A permanent, player-visible game event (kept in production). `color` = the agent's colour. */
  history(text: string, color?: number): void {
    this.add('history', text, color)
  }

  /** Developer diagnostics — suppressed (and tree-shaken) in production. */
  debug(text: string): void {
    if (!DEBUG) return
    this.add('debug', text)
    console.debug(`[game] ${text}`)
  }

  private add(kind: LogKind, text: string, color?: number): void {
    const entry: LogEntry = { seq: ++this.seq, turn: this.getTurn(), kind, text, color }
    this.entries.push(entry)
    if (this.entries.length > this.cap) this.entries.shift()
    for (const listener of this.listeners) listener(entry)
  }

  all(): readonly LogEntry[] {
    return this.entries
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Notified when the log is wiped (e.g. on a new game) so views can rebuild. */
  onClear(listener: () => void): () => void {
    this.clearListeners.add(listener)
    return () => this.clearListeners.delete(listener)
  }

  clear(): void {
    this.entries = []
    this.seq = 0
    for (const listener of this.clearListeners) listener()
  }
}

export const gameLog = new GameLog()
