import Phaser from 'phaser'
import { BootScene } from './scenes/BootScene'
import { MainMenuScene } from './scenes/MainMenuScene'
import { LoadingScene } from './scenes/LoadingScene'
import { AdventureMapScene } from './scenes/AdventureMapScene'
import { TownScene } from './scenes/TownScene'
import { CombatScene } from './scenes/CombatScene'
import { UIOverlayScene } from './scenes/UIOverlayScene'
import { LevelUpScene } from './scenes/LevelUpScene'
import { GameOverScene } from './scenes/GameOverScene'

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  width: 1280,
  height: 720,
  parent: 'game',
  backgroundColor: '#000000',
  scene: [BootScene, MainMenuScene, LoadingScene, AdventureMapScene, TownScene, CombatScene, LevelUpScene, GameOverScene, UIOverlayScene],
}

new Phaser.Game(config)
