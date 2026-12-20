import type { Context } from 'hono'
import type * as v4 from 'zod/v4/core'
import { badRequest } from '@liteuni/litekeep-core'
import { safeParse } from 'zod/v4/core'

/** Reads and validates an optional JSON body, treating empty bodies as {} */
export async function parseOptionalJsonBody<T extends v4.$ZodType>(c: Context, schema: T): Promise<v4.infer<T>> {
  const raw = await c.req.text()
  let parsedJson: unknown = {}
  if (raw.trim().length > 0) {
    try {
      parsedJson = JSON.parse(raw)
    } catch {
      throw badRequest('Invalid JSON body')
    }
  }

  const result = safeParse(schema, parsedJson)
  if (!result.success) {
    const message = result.error.issues[0]?.message ?? 'Invalid request'
    throw badRequest(message)
  }
  return result.data
}
