import type { Accessor } from 'solid-js'
import { createEffect, createSignal, untrack } from 'solid-js'

type QueryKeyPart = string | number | boolean | null | undefined
export type QueryKey = readonly QueryKeyPart[]

interface CacheEntry {
  key: QueryKey
  serialized: string
  data: unknown
  hasData: boolean
  error: unknown
  inFlight: Promise<unknown> | null
  subscribers: Set<() => void>
}

export interface CreateQueryOptions<T> {
  key: Accessor<QueryKey> | QueryKey
  fetcher: (signal: AbortSignal) => Promise<T>
  enabled?: Accessor<boolean> | boolean
  initialData?: T
}

export interface QueryResult<T> {
  data: Accessor<T | undefined>
  error: Accessor<unknown>
  isLoading: Accessor<boolean>
  isFetching: Accessor<boolean>
  refetch: () => Promise<T | undefined>
  setData: (next: T | ((prev: T | undefined) => T)) => void
}

export interface CreateInfiniteQueryOptions<TPage, TCursor = string | null> {
  key: Accessor<QueryKey> | QueryKey
  fetcher: (cursor: TCursor | undefined, signal: AbortSignal) => Promise<TPage>
  getNextCursor: (lastPage: TPage) => TCursor | null | undefined
  enabled?: Accessor<boolean> | boolean
}

export interface InfiniteQueryResult<TPage> {
  pages: Accessor<TPage[]>
  error: Accessor<unknown>
  isLoading: Accessor<boolean>
  isFetching: Accessor<boolean>
  isFetchingNextPage: Accessor<boolean>
  hasNextPage: Accessor<boolean>
  fetchNextPage: () => Promise<TPage | undefined>
  refetch: () => Promise<void>
}

export interface CreateMutationOptions<TInput, TOutput> {
  mutationFn: (input: TInput) => Promise<TOutput>
  invalidateKeys?: QueryKey[]
  onSuccess?: (data: TOutput, input: TInput) => void | Promise<unknown>
  onError?: (error: unknown, input: TInput) => void | Promise<unknown>
}

export interface MutationResult<TInput, TOutput> {
  mutate: (input: TInput) => void
  mutateAsync: (input: TInput) => Promise<TOutput>
  isPending: Accessor<boolean>
  error: Accessor<unknown>
  data: Accessor<TOutput | undefined>
  reset: () => void
}

const queryCache = new Map<string, CacheEntry>()
const infiniteInvalidationListeners = new Set<(prefix?: QueryKey) => void>()

function keyStartsWith(key: QueryKey, prefix: QueryKey): boolean {
  if (prefix.length > key.length) {
    return false
  }
  for (let i = 0; i < prefix.length; i++) {
    if (key.at(i) !== prefix.at(i)) {
      return false
    }
  }
  return true
}

function getOrCreateEntry(key: QueryKey, initialData?: unknown): CacheEntry {
  const serialized = JSON.stringify(key)
  let entry = queryCache.get(serialized)
  if (!entry) {
    entry = {
      key,
      serialized,
      data: initialData,
      hasData: initialData !== undefined,
      error: undefined,
      inFlight: null,
      subscribers: new Set(),
    }
    queryCache.set(serialized, entry)
  }
  return entry
}

export function invalidateQueries(prefix?: QueryKey): void {
  for (const entry of queryCache.values()) {
    if (!prefix || keyStartsWith(entry.key, prefix)) {
      for (const notify of entry.subscribers) {
        notify()
      }
    }
  }
  for (const notify of infiniteInvalidationListeners) {
    notify(prefix)
  }
}

export function clearQueryCache(): void {
  queryCache.clear()
}

function resolveAccessor<T>(input: Accessor<T> | T): T {
  return typeof input === 'function' ? (input as Accessor<T>)() : input
}

export function createQuery<T>(options: CreateQueryOptions<T>): QueryResult<T> {
  const initial = options.initialData
  const [dataBox, setDataBox] = createSignal<{ value: T | undefined }>({ value: initial })
  const data = (): T | undefined => dataBox().value
  const [error, setError] = createSignal<unknown>(undefined)
  const [isLoading, setIsLoading] = createSignal(false)
  const [isFetching, setIsFetching] = createSignal(false)

  let activeController: AbortController | null = null

  async function executeFetch(entry: CacheEntry, force = false): Promise<T | undefined> {
    if (!force && entry.inFlight) {
      return (await entry.inFlight) as T
    }

    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    setError(undefined)
    if (!entry.hasData) {
      setIsLoading(true)
    }
    setIsFetching(true)

    const requestPromise = untrack(async () => options.fetcher(controller.signal))
    entry.inFlight = requestPromise

    try {
      const result = await requestPromise
      entry.data = result
      entry.hasData = true
      entry.error = undefined
      setDataBox({ value: result })
      return result
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return undefined
      }
      entry.error = err
      setError(err)
      return undefined
    } finally {
      if (entry.inFlight === requestPromise) {
        entry.inFlight = null
      }
      setIsLoading(false)
      setIsFetching(false)
    }
  }

  createEffect(
    () => {
      const enabled = options.enabled === undefined ? true : resolveAccessor(options.enabled)
      const key = resolveAccessor(options.key)
      return { enabled, key, serialized: JSON.stringify(key) }
    },
    state => {
      const entry = getOrCreateEntry(state.key, initial)
      if (entry.hasData) {
        setDataBox({ value: entry.data as T })
      } else {
        setDataBox({ value: initial })
      }

      if (!state.enabled) {
        setIsLoading(false)
        setIsFetching(false)
        return
      }

      const handleInvalidate = (): void => {
        void executeFetch(entry, true)
      }
      entry.subscribers.add(handleInvalidate)
      void executeFetch(entry, !entry.hasData)

      return () => {
        entry.subscribers.delete(handleInvalidate)
        activeController?.abort()
      }
    },
  )

  async function refetch(): Promise<T | undefined> {
    const key = untrack(() => resolveAccessor(options.key))
    const entry = getOrCreateEntry(key, initial)
    return executeFetch(entry, true)
  }

  function setData(next: T | ((prev: T | undefined) => T)): void {
    const key = untrack(() => resolveAccessor(options.key))
    const entry = getOrCreateEntry(key, initial)
    const computed = typeof next === 'function' ? (next as (prev: T | undefined) => T)(untrack(data)) : next
    entry.data = computed
    entry.hasData = true
    setDataBox({ value: computed })
  }

  return {
    data,
    error,
    isLoading,
    isFetching,
    refetch,
    setData,
  }
}

export function createInfiniteQuery<TPage, TCursor = string | null>(
  options: CreateInfiniteQueryOptions<TPage, TCursor>,
): InfiniteQueryResult<TPage> {
  const [pages, setPages] = createSignal<TPage[]>([])
  const [error, setError] = createSignal<unknown>(undefined)
  const [isLoading, setIsLoading] = createSignal(false)
  const [isFetching, setIsFetching] = createSignal(false)
  const [isFetchingNextPage, setIsFetchingNextPage] = createSignal(false)

  let activeController: AbortController | null = null

  const hasNextPage = (): boolean => {
    const last = pages().at(-1)
    if (last === undefined) {
      return false
    }
    const cursor = options.getNextCursor(last)
    return cursor !== null && cursor !== undefined
  }

  async function loadFirstPage(): Promise<void> {
    activeController?.abort()
    const controller = new AbortController()
    activeController = controller

    setError(undefined)
    if (untrack(pages).length === 0) {
      setIsLoading(true)
    }
    setIsFetching(true)

    try {
      const firstPage = await untrack(async () => options.fetcher(undefined, controller.signal))
      setPages([firstPage])
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err)
      }
    } finally {
      setIsLoading(false)
      setIsFetching(false)
    }
  }

  async function fetchNextPage(): Promise<TPage | undefined> {
    const last = untrack(pages).at(-1)
    if (last === undefined || isFetchingNextPage()) {
      return undefined
    }
    const cursor = options.getNextCursor(last)
    if (cursor === null || cursor === undefined) {
      return undefined
    }

    const controller = new AbortController()
    activeController = controller
    setIsFetchingNextPage(true)
    setIsFetching(true)
    setError(undefined)

    try {
      const nextPage = await untrack(async () => options.fetcher(cursor, controller.signal))
      setPages(prev => [...prev, nextPage])
      return nextPage
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err)
      }
      return undefined
    } finally {
      setIsFetchingNextPage(false)
      setIsFetching(false)
    }
  }

  createEffect(
    () => {
      const enabled = options.enabled === undefined ? true : resolveAccessor(options.enabled)
      const key = resolveAccessor(options.key)
      return { enabled, key, serialized: JSON.stringify(key) }
    },
    state => {
      if (!state.enabled) {
        setPages([])
        setIsLoading(false)
        setIsFetching(false)
        return
      }
      setPages([])
      void loadFirstPage()

      const handleInvalidate = (prefix?: QueryKey): void => {
        if (!prefix || keyStartsWith(state.key, prefix)) {
          void loadFirstPage()
        }
      }
      infiniteInvalidationListeners.add(handleInvalidate)
      return () => {
        infiniteInvalidationListeners.delete(handleInvalidate)
        activeController?.abort()
      }
    },
  )

  return {
    pages,
    error,
    isLoading,
    isFetching,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch: loadFirstPage,
  }
}

export function createMutation<TInput, TOutput>(
  options: CreateMutationOptions<TInput, TOutput>,
): MutationResult<TInput, TOutput> {
  const [isPending, setIsPending] = createSignal(false)
  const [error, setError] = createSignal<unknown>(undefined)
  const [data, setData] = createSignal<TOutput | undefined>(undefined)

  async function mutateAsync(input: TInput): Promise<TOutput> {
    setIsPending(true)
    setError(undefined)
    try {
      const result = await options.mutationFn(input)
      setData(() => result)
      if (options.invalidateKeys) {
        for (const key of options.invalidateKeys) {
          invalidateQueries(key)
        }
      }
      await options.onSuccess?.(result, input)
      return result
    } catch (err) {
      setError(err)
      await options.onError?.(err, input)
      throw err
    } finally {
      setIsPending(false)
    }
  }

  function mutate(input: TInput): void {
    void mutateAsync(input).catch(() => undefined)
  }

  function reset(): void {
    setError(undefined)
    setData(undefined)
    setIsPending(false)
  }

  return {
    mutate,
    mutateAsync,
    isPending,
    error,
    data,
    reset,
  }
}
