import type { z } from 'zod'
import { badRequest } from '../errors/app-error'

export function parseInput<T extends z.ZodType>(schema: T, input: z.input<T>): z.output<T> {
  const result = schema.safeParse(input)
  if (!result.success) {
    const message = result.error.issues.map(i => i.message).join('; ')
    throw badRequest(message || 'Invalid input', result.error)
  }
  return result.data
}
