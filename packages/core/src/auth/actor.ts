import type { AuthedContext } from '../context/context'
import { forbidden, notFound } from '../errors/app-error'

export type Actor = { type: 'user'; userId: string; role: 'admin' | 'user' | null } | { type: 'system'; userId: string }

export function actorUserId(actor: Actor): string {
  return actor.userId
}

export function actorFromContext(ctx: AuthedContext): Actor {
  return {
    type: 'user',
    userId: ctx.user.id,
    role: ctx.user.role,
  }
}

export function assertOwnership(
  actor: Actor,
  resourceUserId: string,
  opts?: { notFoundOnDeny?: boolean; notFoundMessage?: string },
): void {
  if (actorUserId(actor) === resourceUserId) {
    return
  }

  if (opts?.notFoundOnDeny) {
    throw notFound(opts.notFoundMessage ?? 'Resource not found')
  }

  throw forbidden('User is not allowed to access resource')
}

declare const accessBrand: unique symbol

/** Branded resource proven to have passed an authorization check */
export type Authorized<T, Access extends string = 'owner'> = T & {
  readonly [accessBrand]: Access
}

export async function authorize<T, Access extends string = 'owner'>(
  resource: T,
  check: () => void | Promise<void>,
): Promise<Authorized<T, Access>> {
  await check()
  return resource as Authorized<T, Access>
}
