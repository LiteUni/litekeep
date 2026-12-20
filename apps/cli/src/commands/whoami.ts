import type { CliRuntimeDeps } from './context.ts'
import { command } from 'clerc'
import { requireData } from '../client/client.ts'
import { printObject } from '../display/output.ts'
import { failWithError, resolveRuntimeConnection } from './context.ts'

export function createWhoamiCommand(deps: CliRuntimeDeps = {}) {
  return command('whoami', {
    description: 'Return info about the owner of this API key',
    run: async ctx => {
      try {
        const { conn, json } = resolveRuntimeConnection(ctx, deps)
        const user = requireData(await conn.api.GET('/users/me'))
        printObject(ctx.terminal, user, json)
      } catch (error) {
        failWithError(ctx, 'Unable to fetch information about the owner of this API key', error)
      }
    },
  })
}
