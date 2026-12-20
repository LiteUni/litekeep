import type { RequestContext } from '../context/context'
import type { EventLogType } from './types'
import { addLogFields, withEventLog } from './logger'

export async function runWithRequestEventLog<T>(
  name: EventLogType,
  ctx: RequestContext,
  fn: () => Promise<T>,
): Promise<T> {
  return withEventLog(name, async () => {
    addLogFields({
      actor: ctx.user ? 'user' : 'anonymous',
      'user.id': ctx.user?.id,
      'user.role': ctx.user?.role,
      'user.ip': ctx.req.ip ?? undefined,
      'auth.type': ctx.auth?.type,
      'auth.apiKeyId': ctx.auth?.type === 'apiKey' ? ctx.auth.keyId : undefined,
    })
    return fn()
  })
}
