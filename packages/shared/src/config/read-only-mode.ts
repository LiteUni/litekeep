export interface ReadOnlyModeConfig {
  demoMode?: unknown
  readOnlyMode?: boolean
}

export function getReadOnlyModeError(config: ReadOnlyModeConfig): string | null {
  if (
    config.demoMode !== undefined &&
    config.demoMode !== null &&
    config.demoMode !== false &&
    config.demoMode !== '' &&
    config.demoMode !== 0
  ) {
    return 'Mutations are not allowed in demo mode'
  }
  if (config.readOnlyMode) {
    return 'LiteKeep is in read-only mode'
  }
  return null
}
