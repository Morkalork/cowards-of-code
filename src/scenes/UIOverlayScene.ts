import Phaser from 'phaser'
import { gameLog, DEBUG } from '../utils/game-log'
import type { LogEntry } from '../utils/game-log'

const FRAMES = ['|', '/', '—', '\\']

// ── Console layout ─────────────────────────────────────────────────────────────
// Docked low (below the map) so it no longer overlaps the player event-log strip,
// which occupies the bottom ~190px above the 80px HUD (i.e. it starts at y≈450).
const PANEL_X = 8
const PANEL_Y = 206
const PANEL_W = 600
const PANEL_H = 236
const PAD = 10
const VIEW_X = PANEL_X + PAD
const VIEW_Y = PANEL_Y + 34
const VIEW_W = PANEL_W - PAD * 2
const VIEW_H = PANEL_H - 44
const LINE_FONT = '12px'
const MAX_LINES = 400   // rendered-line cap (older lines are dropped from view)

const COLOR_HISTORY = '#cdd6e6'
const COLOR_DEBUG   = '#d98c3a'

export class UIOverlayScene extends Phaser.Scene {
  private spinnerChar!: Phaser.GameObjects.Text
  private spinnerLabel!: Phaser.GameObjects.Text
  private frameIdx = 0
  private ticker?: Phaser.Time.TimerEvent

  // Console state
  private consoleCont!: Phaser.GameObjects.Container
  private scrollCont!: Phaser.GameObjects.Container
  private headerText!: Phaser.GameObjects.Text
  private hintLabel!: Phaser.GameObjects.Text
  private lines: Phaser.GameObjects.Text[] = []
  private consoleOpen = false
  private showDebug = DEBUG
  private scrollOffset = 0
  private contentHeight = 0
  private stickToBottom = true

  constructor() {
    super({ key: 'UIOverlay' })
  }

  create() {
    const { width } = this.scale

    this.spinnerLabel = this.add.text(width - 30, 8, 'loading', {
      fontSize: '11px', color: '#6688aa', fontFamily: 'monospace',
    }).setOrigin(1, 0).setVisible(false)

    this.spinnerChar = this.add.text(width - 10, 6, FRAMES[0], {
      fontSize: '16px', color: '#60e090', fontFamily: 'monospace',
    }).setOrigin(1, 0).setVisible(false)

    this.buildConsole()

    this.scene.bringToTop()
  }

  // ── Spinner ─────────────────────────────────────────────────────────────────

  showSpinner() {
    this.scene.bringToTop()
    this.spinnerChar.setVisible(true)
    this.spinnerLabel.setVisible(true)
    this.frameIdx = 0
    this.spinnerChar.setText(FRAMES[0])
    this.ticker?.destroy()
    this.ticker = this.time.addEvent({
      delay: 120,
      repeat: -1,
      callback: () => {
        this.frameIdx = (this.frameIdx + 1) % FRAMES.length
        this.spinnerChar.setText(FRAMES[this.frameIdx])
      },
    })
  }

  hideSpinner() {
    this.ticker?.destroy()
    this.ticker = undefined
    this.spinnerChar.setVisible(false)
    this.spinnerLabel.setVisible(false)
  }

  // ── Event console ─────────────────────────────────────────────────────────────

  /** Other scenes check this to ignore clicks that land on the open console. */
  isConsoleOpen(): boolean {
    return this.consoleOpen
  }

  private buildConsole() {
    // Always-visible toggle hint (non-interactive so it never eats map clicks).
    this.add.text(PANEL_X, 6, '` log', {
      fontSize: '11px', color: '#4a5a72', fontFamily: 'monospace',
    }).setDepth(999)

    this.consoleCont = this.add.container(0, 0).setDepth(1000).setVisible(false)

    const bg = this.add.rectangle(PANEL_X, PANEL_Y, PANEL_W, PANEL_H, 0x05070f, 0.92)
      .setOrigin(0).setStrokeStyle(1, 0x2a3550)
    this.headerText = this.add.text(PANEL_X + PAD, PANEL_Y + 8, '', {
      fontSize: '13px', color: '#e0c060', fontFamily: 'monospace',
    })
    this.hintLabel = this.add.text(PANEL_X + PANEL_W - PAD, PANEL_Y + 8, '', {
      fontSize: '10px', color: '#5a6a86', fontFamily: 'monospace',
    }).setOrigin(1, 0)

    this.scrollCont = this.add.container(VIEW_X, VIEW_Y)
    const maskG = this.make.graphics({ x: 0, y: 0 })
    maskG.fillStyle(0xffffff)
    maskG.fillRect(VIEW_X, VIEW_Y, VIEW_W, VIEW_H)
    this.scrollCont.setMask(maskG.createGeometryMask())

    this.consoleCont.add([bg, this.headerText, this.hintLabel, this.scrollCont])

    this.rebuildLines()
    this.updateHeader()

    // Stream new entries in as they happen; rebuild when the log is wiped.
    gameLog.subscribe(entry => this.onEntry(entry))
    gameLog.onClear(() => this.rebuildLines())

    // Keyboard: ` toggles, and while open d/k filter/clear.
    const kb = this.input.keyboard
    kb?.on('keydown-BACKTICK', () => this.toggleConsole())
    kb?.on('keydown-D', () => { if (this.consoleOpen && DEBUG) this.toggleDebug() })
    kb?.on('keydown-K', () => { if (this.consoleOpen) this.clearConsole() })

    // Wheel scrolls the visible log.
    this.input.on('wheel', (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      if (!this.consoleOpen) return
      this.scrollBy(dy)
    })
  }

  private toggleConsole() {
    this.consoleOpen = !this.consoleOpen
    this.consoleCont.setVisible(this.consoleOpen)
    if (this.consoleOpen) {
      this.scene.bringToTop()
      this.stickToBottom = true
      this.relayout()
    }
  }

  private toggleDebug() {
    this.showDebug = !this.showDebug
    this.rebuildLines()
    this.updateHeader()
  }

  private clearConsole() {
    gameLog.clear()   // fires onClear → rebuildLines()
  }

  private updateHeader() {
    this.headerText.setText('EVENT LOG')
    const parts = ['` close', 'scroll: wheel', 'k clear']
    if (DEBUG) parts.push(`d debug:${this.showDebug ? 'on' : 'off'}`)
    this.hintLabel.setText(parts.join('   '))
  }

  private passesFilter(entry: LogEntry): boolean {
    return entry.kind === 'history' || this.showDebug
  }

  private onEntry(entry: LogEntry) {
    if (!this.scrollCont) return
    if (!this.passesFilter(entry)) return
    this.appendLine(entry)
    if (this.consoleOpen) this.relayout()
  }

  private rebuildLines() {
    for (const t of this.lines) t.destroy()
    this.lines = []
    for (const entry of gameLog.all()) {
      if (this.passesFilter(entry)) this.appendLine(entry)
    }
    this.relayout()
  }

  private appendLine(entry: LogEntry) {
    const prefix = `T${entry.turn} ` + (entry.kind === 'debug' ? '· ' : '')
    const text = this.add.text(0, 0, prefix + entry.text, {
      fontSize: LINE_FONT,
      color: entry.kind === 'debug' ? COLOR_DEBUG : COLOR_HISTORY,
      fontFamily: 'monospace',
      wordWrap: { width: VIEW_W },
    })
    this.scrollCont.add(text)
    this.lines.push(text)
    // Cap rendered lines so a chatty debug stream can't grow without bound.
    while (this.lines.length > MAX_LINES) {
      this.lines.shift()?.destroy()
    }
  }

  private relayout() {
    let y = 0
    for (const t of this.lines) {
      t.setY(y)
      y += t.height
    }
    this.contentHeight = y
    if (this.stickToBottom) this.scrollOffset = Math.max(0, this.contentHeight - VIEW_H)
    this.applyScroll()
  }

  private scrollBy(dy: number) {
    const max = Math.max(0, this.contentHeight - VIEW_H)
    this.scrollOffset = Phaser.Math.Clamp(this.scrollOffset + dy, 0, max)
    this.stickToBottom = this.scrollOffset >= max - 1
    this.applyScroll()
  }

  private applyScroll() {
    this.scrollCont.setY(VIEW_Y - this.scrollOffset)
  }
}
