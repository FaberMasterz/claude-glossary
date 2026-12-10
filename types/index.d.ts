export type GlossaryLevel = 'beginner' | 'intermediate' | 'expert'

export type GlossarySettings = {
  /** The mod asks Claude to mark terms. */
  isOn: boolean
  /** How expert the person is: decides which terms get marked. */
  level: GlossaryLevel
  /** Terms the person already knows: never marked. */
  known: string[]
  /** Terms the person wants to learn: always marked. */
  toLearn?: string[]
}

declare module 'claude-code' {
  interface PluginState {
    glossary: { settings: Shaped<GlossarySettings> }
  }
}
