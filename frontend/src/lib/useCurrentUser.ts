import { IdentityService } from '@current-client-bindings/app'
import { useIdentityVersion } from './identities'
import { useAsyncData } from './useAsyncData'

export function useCurrentUser(repoPath: string | null) {
  const refreshKey = useIdentityVersion()
  return useAsyncData(() => (repoPath ? IdentityService.GetCurrentUser(repoPath) : null), [repoPath], { refreshKey })
    .data
}
