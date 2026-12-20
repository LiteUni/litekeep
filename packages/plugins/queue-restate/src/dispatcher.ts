import type { RunnerJobData, RunnerResult, SerializedError } from './types'
import type { Queue, QueueOptions, RunnerOptions } from '@liteuni/litekeep-shared/queueing'
import { tryCatch } from '@liteuni/litekeep-shared/utils/try-catch'
import * as restate from '@restatedev/restate-sdk'
import { envConfig } from './env'
import { runnerServiceName } from './runner'
import { ReenqueueRequested, RestateSemaphore } from './semaphore'

interface RunnerService<T, R> {
  run: (ctx: restate.Context, data: RunnerJobData<T>) => Promise<RunnerResult<R>>
  onCompleted: (ctx: restate.Context, data: { job: RunnerJobData<T>; result: R }) => Promise<void>
  onError: (ctx: restate.Context, data: { job: RunnerJobData<T>; error: SerializedError }) => Promise<void>
}

interface DispatchPayload<T> {
  payload: T
  queuedIdempotencyKey?: string
  priority: number
  groupId?: string
}

function toSerializedError(error: unknown): SerializedError {
  if (!(error instanceof Error)) {
    return { name: 'RPCError', message: String(error), stack: undefined }
  }
  // TerminalError stacks can be non-deterministic (restatedev/sdk-typescript#656)
  return {
    name: error.name,
    message: error.message,
    stack: error instanceof restate.TerminalError ? undefined : error.stack,
  }
}

async function acquireLeaseOrSkip<T>(
  ctx: restate.Context,
  semaphore: RestateSemaphore,
  queueName: string,
  jobId: string,
  data: DispatchPayload<T>,
  priority: number,
): Promise<string | null> {
  for (;;) {
    const acquireResult = await tryCatch(semaphore.acquire(priority, data.groupId, data.queuedIdempotencyKey))
    if (!acquireResult.error) {
      if (acquireResult.data === false || acquireResult.data === '') {
        ctx.console.debug(`Dispatcher skipping queue ${queueName} job ${jobId} due to existing idempotency key`)
        return null
      }
      return acquireResult.data
    }
    if (acquireResult.error instanceof ReenqueueRequested) {
      ctx.console.debug(`Dispatcher re-enqueue requested for queue ${queueName} job ${jobId}`)
      continue
    }
    throw acquireResult.error
  }
}

async function runAttempt<T, R>(
  ctx: restate.Context,
  runner: restate.Client<RunnerService<T, R>>,
  semaphore: RestateSemaphore,
  leaseId: string,
  jobData: RunnerJobData<T>,
  queueName: string,
  runNumber: number,
): Promise<'done' | 'rate_limit' | 'retry'> {
  const res = await tryCatch(runner.run(jobData))
  if (res.error) {
    const serialized = toSerializedError(res.error)
    ctx.console.debug(`Dispatcher RPC error for queue ${queueName} job ${jobData.id}: ${serialized.message}`)
    await semaphore.release(leaseId)
    if (res.error instanceof restate.CancelledError) {
      throw res.error
    }
    await tryCatch(runner.onError({ job: jobData, error: serialized }))
    const baseMs = Math.min(5000 * 2 ** runNumber, 60000)
    await ctx.sleep(Math.floor(ctx.rand.random() * baseMs), 'rpc error retry')
    return 'retry'
  }

  const result = res.data
  if (result.type === 'rate_limit') {
    ctx.console.debug(`Dispatcher rate limit for queue ${queueName} job ${jobData.id} (delayMs=${result.delayMs})`)
    await semaphore.release(leaseId)
    await ctx.sleep(result.delayMs, 'rate limit retry')
    return 'rate_limit'
  }

  if (result.type === 'error') {
    // Notify runner before releasing semaphore so inFlight tracking stays consistent
    ctx.console.debug(`Dispatcher runner error for queue ${queueName} job ${jobData.id}: ${result.error.message}`)
    await tryCatch(runner.onError({ job: jobData, error: result.error }))
    await semaphore.release(leaseId)
    await ctx.sleep(1000, 'error retry')
    return 'retry'
  }

  ctx.console.debug(`Dispatcher completed queue ${queueName} job ${jobData.id}`)
  await tryCatch(runner.onCompleted({ job: jobData, result: result.value }))
  await semaphore.release(leaseId)
  return 'done'
}

export function buildDispatcherService<T, R>(queue: Queue<T>, opts: RunnerOptions<T>, queueOpts: QueueOptions) {
  const numRetries = queueOpts.defaultJobArgs.numRetries
  const runnerName = runnerServiceName(queue.name())

  return restate.service({
    name: queue.name(),
    options: {
      inactivityTimeout: {
        seconds: envConfig.RESTATE_DISPATCHER_INACTIVITY_TIMEOUT_SECS,
      },
      retryPolicy: {
        maxAttempts: numRetries,
        initialInterval: {
          seconds: 5,
        },
        maxInterval: {
          minutes: 1,
        },
      },
      journalRetention: {
        days: 3,
      },
    },
    handlers: {
      run: async (ctx: restate.Context, data: DispatchPayload<T>) => {
        const id = ctx.request().id
        const priority = data.priority ?? 0
        const semaphore = new RestateSemaphore(
          ctx,
          `queue:${queue.name()}`,
          opts.concurrency,
          Math.ceil(opts.timeoutSecs * 1.5 * 1000),
        )
        const runner = ctx.serviceClient<RunnerService<T, R>>({
          name: runnerName,
        })

        let runNumber = 0
        while (runNumber <= numRetries) {
          ctx.console.debug(
            `Dispatcher attempt ${runNumber} for queue ${queue.name()} job ${id} (priority=${priority}, groupId=${data.groupId ?? 'none'})`,
          )
          const leaseId = await acquireLeaseOrSkip(ctx, semaphore, queue.name(), id, data, priority)
          if (leaseId === null) {
            return
          }
          ctx.console.debug(`Dispatcher acquired lease ${leaseId} for queue ${queue.name()} job ${id}`)

          const jobData: RunnerJobData<T> = {
            id,
            data: data.payload,
            priority,
            runNumber,
            numRetriesLeft: numRetries - runNumber,
            timeoutSecs: opts.timeoutSecs,
          }

          const outcome = await runAttempt(ctx, runner, semaphore, leaseId, jobData, queue.name(), runNumber)
          if (outcome === 'done') {
            return
          }
          if (outcome === 'retry') {
            runNumber++
          }
        }
      },
    },
  })
}
