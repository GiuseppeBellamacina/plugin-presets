declare module 'claude-code' {
  interface PluginState {
    'plugin-presets': {
      /** What lib/cli.mjs state said last: whether a preset is applied, which, and every preset's name. */
      summary: { applied: boolean; active: string[]; presets: string[] }
      /** Presets ticked in the pane, not applied yet. */
      picked: string[]
      message: string | null
    }
  }
}
