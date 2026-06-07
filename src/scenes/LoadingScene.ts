import Phaser from 'phaser'
import { GameState } from '../game/state/GameState'
import { loadGame } from '../game/state/save'
import type { UIOverlayScene } from './UIOverlayScene'
import { TILE_COLORS, colorToHex } from '../game/maps/tileColors'
import { TILE_SIZE } from '../game/maps/testMap'

const ROWS_PER_TICK = 2   // rows rendered per frame — keeps bar visibly animated

export class LoadingScene extends Phaser.Scene {
  private loadFromSave = false

  constructor() {
    super({ key: 'LoadingScene' })
  }

  init(data: { load?: boolean }) {
    this.loadFromSave = data?.load === true
  }

  create() {
    const { width, height } = this.scale

    // Clean up any leftover texture from a previous game
    if (this.textures.exists('map_tiles')) this.textures.remove('map_tiles')

    this.add.rectangle(0, 0, width, height, 0x080c18).setOrigin(0)

    this.add.text(width / 2, height / 2 - 60, 'COWARDS OF CODE', {
      fontSize: '40px', color: '#e0c060', fontStyle: 'bold', fontFamily: 'monospace',
    }).setOrigin(0.5)

    const loadingText = this.add.text(width / 2, height / 2 + 10, 'Initialising...', {
      fontSize: '18px', color: '#aabbcc', fontFamily: 'monospace',
    }).setOrigin(0.5)

    const barW = 320
    const barX = width / 2 - barW / 2
    const barY = height / 2 + 50
    this.add.rectangle(barX, barY, barW, 12, 0x1a2840).setOrigin(0)
    const barFill = this.add.rectangle(barX, barY, 0, 12, 0x4488cc).setOrigin(0)

    const pctText = this.add.text(width / 2, barY + 20, '0%', {
      fontSize: '12px', color: '#6688aa', fontFamily: 'monospace',
    }).setOrigin(0.5, 0)

    // Build game state (fast — pure data, no rendering)
    if (this.loadFromSave) {
      // loadGame() may have already run from the menu; re-run is harmless and
      // guarantees the singleton is populated even if the scene was entered directly.
      if (!GameState.getInstance().map) loadGame()
    } else {
      GameState.getInstance().newGame()
    }
    const map = GameState.getInstance().map!

    // Prepare off-screen canvas for tile pre-rendering
    const canvas = document.createElement('canvas')
    canvas.width  = map.width  * TILE_SIZE
    canvas.height = map.height * TILE_SIZE
    const ctx = canvas.getContext('2d')!

    let row = 0
    const totalRows = map.height

    const ticker = this.time.addEvent({
      delay: 16,
      loop: true,
      callback: () => {
        // Render ROWS_PER_TICK rows per frame
        const end = Math.min(row + ROWS_PER_TICK, totalRows)
        for (; row < end; row++) {
          for (let x = 0; x < map.width; x++) {
            const tile = map.tiles[row][x]
            ctx.fillStyle = colorToHex(TILE_COLORS[tile])
            ctx.fillRect(x * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE)
            ctx.strokeStyle = 'rgba(0,0,0,0.15)'
            ctx.lineWidth = 1
            ctx.strokeRect(x * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE)
          }
        }

        const progress = row / totalRows
        barFill.setSize(Math.round(barW * progress), 12)
        pctText.setText(`${Math.floor(progress * 100)}%`)
        loadingText.setText('Rendering map...')

        if (row >= totalRows) {
          ticker.destroy()
          barFill.setSize(barW, 12)
          pctText.setText('100%')
          loadingText.setText('Ready!')

          // Register canvas as a Phaser texture so AdventureMapScene can use it
          this.textures.addCanvas('map_tiles', canvas)

          ;(this.scene.get('UIOverlay') as UIOverlayScene | null)?.showSpinner()
          this.time.delayedCall(120, () => this.scene.start('AdventureMapScene'))
        }
      },
    })
  }
}
