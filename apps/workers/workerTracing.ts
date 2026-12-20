import type { EventLogType } from '@liteuni/litekeep-core/events'
import type { DequeuedJob } from '@liteuni/litekeep-shared/queueing'
import { addLogFields, withEventLog } from '@liteuni/litekeep-core/events'
import { getTracer, withSpan } from '@liteuni/litekeep-core/tracing'

const tracer = getTracer('@liteuni/litekeep-workers')

type WorkerRunFn<TData, TResult = void> = (job: DequeuedJob<TData>) => Promise<TResult>

/**
 * Wraps a worker run function with OpenTelemetry tracing.
 * Creates a span for each job execution and automatically handles error recording.
 *
 * @param name - The name of the span (e.g., "feedWorker.run", "crawlerWorker.run")
 * @param fn - The worker run function to wrap
 * @returns A wrapped function that executes within a traced span
 *
 * @example
 * ```ts
 * const run = withWorkerTracing("feedWorker.run", async (job) => {
 *   // Your worker logic here
 * });
 * ```
 */
export function withWorkerTracing<TData, TResult = void>(
  name: string,
  fn: WorkerRunFn<TData, TResult>,
): WorkerRunFn<TData, TResult> {
  return async (job: DequeuedJob<TData>): Promise<TResult> => {
    return withSpan(
      tracer,
      name,
      {
        attributes: {
          'job.id': job.id,
          'job.priority': job.priority,
          'job.runNumber': job.runNumber,
        },
      },
      async () => fn(job),
    )
  }
}

export function withWorkerEventLog<TData, TResult = void>(
  name: EventLogType,
  fn: WorkerRunFn<TData, TResult>,
): WorkerRunFn<TData, TResult> {
  return async (job: DequeuedJob<TData>): Promise<TResult> => {
    return withEventLog(name, async () => {
      addLogFields({
        'job.id': job.id,
        'job.priority': job.priority,
        'job.run_number': job.runNumber,
      })
      return fn(job)
    })
  }
}
