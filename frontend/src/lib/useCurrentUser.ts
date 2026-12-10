import { IdentityService } from '@current-client-bindings/app'
import { useBadgeColorVersion } from './badgeColors'
import { useAsyncData } from './useAsyncData'

export function useCurrentUser(repoPath: string | null) {
  const refreshKey = useBadgeColorVersion()
  return useAsyncData(() => (repoPath ? IdentityService.GetCurrentUser(repoPath) : null), [repoPath], { refreshKey })
    .data
}
