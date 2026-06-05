import Phaser from 'phaser'

export class BootScene extends Phaser.Scene {
  constructor() {
    super({ key: 'BootScene' })
  }

  preload() {
    // Assets loaded here in later phases
  }

  create() {
    this.scene.launch('UIOverlay')
    this.scene.start('MainMenuScene')
  }
}
