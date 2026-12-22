import { PlatformService, RemoteService } from '@current-client-bindings/app'
import { errorMessage } from './errors'
import type { Dialogs } from './useDialogs'

// Starts a merge request / pull request for branch: the in-app form when the
// host is on, else the host's pre-filled page, built without the API.
export async function createChangeFor(
  confirm: Dialogs['confirm'],
  repoPath: string,
  branch: string,
  onCreateChange?: (branch: string) => void,
): Promise<void> {
  if (onCreateChange) {
    onCreateChange(branch)
    return
  }
  try {
    const link = await RemoteService.CreateChangeLink(repoPath, branch)
    if (link) await PlatformService.OpenWebPage(link)
  } catch (err: unknown) {
    // Such as for a branch kept local.
    await confirm({ title: 'Not created', message: errorMessage(err), confirmLabel: 'Close', noCancel: true })
  }
}
