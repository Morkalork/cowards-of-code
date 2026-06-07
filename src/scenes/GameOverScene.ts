import Phaser from 'phaser'
import { GameState } from '../game/state/GameState'
import { deleteSave } from '../game/state/save'

/** End-of-game screen: declares the winner and offers a restart. */
export class GameOverScene extends Phaser.Scene {
  constructor() {
    super({ key: 'GameOverScene' })
  }

  create(data: { winnerId?: string }) {
    const { width, height } = this.scale
    const state = GameState.getInstance()
    const winnerId = data.winnerId ?? state.winner ?? 'p1'
    const playerWon = winnerId === 'p1'

    deleteSave()   // the game is decided — clear any save so the menu won't offer Continue

    this.add.rectangle(0, 0, width, height, 0x05060f).setOrigin(0)

    this.add.text(width / 2, height / 2 - 120, playerWon ? 'VICTORY' : 'DEFEAT', {
      fontSize: '72px',
      color: playerWon ? '#60e090' : '#e05050',
      fontStyle: 'bold',
    }).setOrigin(0.5)

    const winnerName = state.players.find(p => p.id === winnerId)?.name ?? winnerId
    this.add.text(width / 2, height / 2 - 40,
      playerWon
        ? 'You captured every town. The codebase is yours.'
        : `${winnerName} captured your town. Game over.`,
      { fontSize: '18px', color: '#8888aa' },
    ).setOrigin(0.5)

    this.add.text(width / 2, height / 2 + 10,
      `Reached Week ${state.week}, ${state.dayName} (Day ${state.dayOfWeek}/7)`,
      { fontSize: '14px', color: '#556' },
    ).setOrigin(0.5)

    const btn = this.add.text(width / 2, height / 2 + 90, '[ NEW GAME ]', {
      fontSize: '30px', color: '#60e090',
    }).setOrigin(0.5).setInteractive({ useHandCursor: true })

    btn.on('pointerover', () => btn.setColor('#ffffff'))
    btn.on('pointerout',  () => btn.setColor('#60e090'))
    btn.on('pointerdown', () => this.scene.start('MainMenuScene'))
  }
}
