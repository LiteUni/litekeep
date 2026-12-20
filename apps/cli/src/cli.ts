import type { CliRuntimeDeps } from './commands/context.ts'
import { cli, Types } from 'clerc'
import { createAdminCommand } from './commands/admin.ts'
import { createAssetsCommand } from './commands/assets.ts'
import { createAuthCommand } from './commands/auth.ts'
import { createBookmarksCommand } from './commands/bookmarks.ts'
import { createDumpCommand } from './commands/dump.ts'
import { createHighlightsCommand } from './commands/highlights.ts'
import { createListsCommand } from './commands/lists.ts'
import { createMigrateCommand } from './commands/migrate.ts'
import { createTagsCommand } from './commands/tags.ts'
import { createWhoamiCommand } from './commands/whoami.ts'
import { createWipeCommand } from './commands/wipe.ts'

declare const __litekeepCliVersion__: string | undefined

const defaultCliVersion = typeof __litekeepCliVersion__ !== 'undefined' ? __litekeepCliVersion__ : '0.36.0'

export function createCli(deps: CliRuntimeDeps = {}) {
  return cli({
    name: 'litekeep',
    version: deps.version ?? defaultCliVersion,
    description: 'CLI to interact with a LiteKeep instance',
    flags: {
      serverAddr: {
        type: Types.String(),
        description: 'Address of the LiteKeep server to connect to',
      },
      apiKey: {
        type: Types.String(),
        description: 'API key to authenticate with the server',
      },
      json: {
        type: Boolean,
        default: false,
        description: 'Output raw JSON',
      },
    },
    commands: [
      createAuthCommand(deps),
      createBookmarksCommand(deps),
      createListsCommand(deps),
      createTagsCommand(deps),
      createHighlightsCommand(deps),
      createAssetsCommand(deps),
      createWhoamiCommand(deps),
      createAdminCommand(deps),
      createDumpCommand(deps),
      createMigrateCommand(deps),
      createWipeCommand(deps),
    ],
  })
}
