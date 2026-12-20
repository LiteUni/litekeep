import type { ZRuleEngineRequest } from '@liteuni/litekeep-core'
import type { DB } from '@liteuni/litekeep-db'
import type { LitekeepEnv } from '@liteuni/litekeep-shared/config'
import { buildImpersonatingAuthedContext, RuleEngine } from '@liteuni/litekeep-core'
import { bookmarks } from '@liteuni/litekeep-db/schema'
import { eq } from 'drizzle-orm'

export async function runRuleEngineJob(env: LitekeepEnv, db: DB, payload: ZRuleEngineRequest): Promise<void> {
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, payload.bookmarkId),
    columns: { userId: true },
  })
  if (!bookmark) {
    return
  }
  const authedCtx = await buildImpersonatingAuthedContext(bookmark.userId, db, env)
  const ruleEngine = await RuleEngine.forBookmark(authedCtx, payload.bookmarkId)
  if (!ruleEngine) {
    return
  }
  await Promise.all(payload.events.map(async event => ruleEngine.onEvent(event)))
}
