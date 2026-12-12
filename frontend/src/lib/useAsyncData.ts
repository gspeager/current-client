import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DependencyList } from 'react'
import { quietCancelledCalls } from './cancelledCalls'
import { errorMessage } from './errors'

quietCancelledCalls()

interface AsyncState<T> {
  data: T | null
  error: string | null
  loading: boolean
}

const IDLE = { data: null, error: null, loading: false }

interface AsyncDataOptions {
  refreshKey?: unknown
  keepData?: boolean
  // Cancel a superseded or unmounted request, as a binding call can be, so its
  // Go work stops. Only for a load whose git commands are safe to kill: one
  // killed while it holds a lock in the repository leaves that lock behind.
  cancelSuperseded?: boolean
}

// Only the newest request may update state, so a slow earlier response can't
// overwrite a later one. A change in `deps` clears the data unless `keepData`
// is set; a change in `refreshKey` (or calling `reload`) always keeps it while
// refetching. `load` returning null means there is nothing to load.
export function useAsyncData<T>(
  load: () => Promise<T> | null,
  deps: DependencyList,
  { refreshKey, keepData = false, cancelSuperseded = false }: AsyncDataOptions = {},
) {
  const [state, setState] = useState<AsyncState<T>>(IDLE)
  const loadRef = useRef(load)
  const cancelRef = useRef(cancelSuperseded)
  const requestId = useRef(0)
  const inFlight = useRef<Promise<T> | null>(null)
  const previousDeps = useRef<DependencyList | null>(null)

  useLayoutEffect(() => {
    loadRef.current = load
    cancelRef.current = cancelSuperseded
  })

  const invalidate = useCallback(() => {
    requestId.current++
    const request = inFlight.current as (Promise<T> & { cancel?: () => unknown }) | null
    inFlight.current = null
    if (cancelRef.current) void request?.cancel?.()
  }, [])

  const run = useCallback(
    (keepData: boolean) => {
      invalidate()
      const id = requestId.current
      const request = loadRef.current()
      inFlight.current = request
      if (!request) {
        setState(IDLE)
        return
      }
      setState((prev) => ({ data: keepData ? prev.data : null, error: null, loading: true }))
      request.then(
        (data) => {
          if (id !== requestId.current) return
          inFlight.current = null
          setState({ data, error: null, loading: false })
        },
        (err: unknown) => {
          if (id !== requestId.current) return
          inFlight.current = null
          setState({ data: null, error: errorMessage(err), loading: false })
        },
      )
    },
    [invalidate],
  )

  useEffect(() => {
    const depsChanged =
      previousDeps.current === null || deps.some((dep, i) => !Object.is(dep, previousDeps.current?.[i]))
    previousDeps.current = deps
    run(keepData || !depsChanged)
    return invalidate
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps is the caller's list, checked where it's written
  }, [...deps, refreshKey])

  const reload = useCallback(() => run(true), [run])

  return { ...state, reload }
}
