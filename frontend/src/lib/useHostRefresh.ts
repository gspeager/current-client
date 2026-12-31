import { useEffect, useState } from 'react'
import { useEventCallback } from 'usehooks-ts'
import { HostService } from '@current-client-bindings/app'
import { errorMessage, isUnreachable } from './errors'
import { useRepeatedRead } from './useRepeatedRead'

const RETRY_AFTER = 5_000
const RETRY_EVERY = 10_000

// Asks the host again on refresh(), and once by itself when nothing has been
// fetched yet. That first load is tried again while the host can't be reached.
export function useHostRefresh(repoPath: string, neverFetched: boolean, onRefreshed: () => void) {
  const [refreshing, setRefreshing] = useState(false)
  const [failure, setFailure] = useState<{ message: string; unreachable: boolean } | null>(null)

  const refresh = useEventCallback(async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await HostService.Refresh(repoPath)
      setFailure(null)
      onRefreshed()
    } catch (err) {
      setFailure({ message: errorMessage(err), unreachable: isUnreachable(err) })
    } finally {
      setRefreshing(false)
    }
  })

  useEffect(() => {
    if (neverFetched) void refresh()
  }, [neverFetched, repoPath, refresh])

  const retrying = neverFetched && !!failure?.unreachable
  useRepeatedRead(refresh, { key: repoPath, on: retrying, wait: RETRY_AFTER, soonest: RETRY_EVERY })

  return {
    refresh: () => void refresh(),
    refreshing,
    refreshError: failure && (retrying ? `${failure.message} Trying again until it answers.` : failure.message),
  }
}
