import { GameState, SAVE_VERSION } from './GameState'
import type { SaveData } from './GameState'
import { gameLog } from '../../utils/game-log'

const SAVE_KEY = 'cowards-of-code-save-v1'

/** True if a usable save exists in localStorage. */
export function hasSave(): boolean {
  try {
    return localStorage.getItem(SAVE_KEY) !== null
  } catch {
    return false
  }
}

/** Metadata for the menu without fully loading the game (week reached + timestamp). */
export function savedGameInfo(): { week: number; dayName: string; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw) as SaveData
    if (data.version !== SAVE_VERSION) return null
    const week = Math.floor((data.turn - 1) / 7) + 1
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    return { week, dayName: dayNames[(data.turn - 1) % 7], savedAt: data.savedAt }
  } catch {
    return null
  }
}

/** Serialize the current game to localStorage. Returns false on failure (e.g. quota). */
export function saveGame(state: GameState = GameState.getInstance()): boolean {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state.toSave()))
    gameLog.history('Game saved.')
    return true
  } catch (err) {
    gameLog.debug(`Save failed: ${String(err)}`)
    return false
  }
}

/** Load the saved game into the singleton. Returns false if absent/corrupt/incompatible. */
export function loadGame(state: GameState = GameState.getInstance()): boolean {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    if (!raw) return false
    const data = JSON.parse(raw) as SaveData
    if (data.version !== SAVE_VERSION) {
      gameLog.debug(`Save version mismatch (${data.version} ≠ ${SAVE_VERSION}); ignoring.`)
      return false
    }
    state.loadSave(data)
    return true
  } catch (err) {
    gameLog.debug(`Load failed: ${String(err)}`)
    return false
  }
}

/** Remove the stored save. */
export function deleteSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY)
  } catch {
    /* ignore */
  }
}
