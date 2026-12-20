export interface ReadOnlyModeConfig {
  demoMode?: unknown
  degradedMode: boolean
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
  if (config.degradedMode) {
    return 'LiteKeep is degraded and in read-only mode'
  }
  return null
}
