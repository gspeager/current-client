import { PlatformService, RemoteService } from '@current-client-bindings/app'
import { errorMessage, ignoreDecorativeFailure } from './errors'
import { allowKeptLocal } from './keepLocal'
import type { Dialogs } from './useDialogs'

// Whether a change can be created from branch, which a mark to keep it local stops.
export async function mayCreateChange(confirm: Dialogs['confirm'], repoPath: string, branch: string): Promise<boolean> {
  const allow = await allowKeptLocal(confirm, repoPath, 'branches', [branch])
  if (!allow) return false
  try {
    await allow()
    return true
  } catch (err: unknown) {
    await confirm({ title: 'Kept local', message: errorMessage(err), confirmLabel: 'Close', noCancel: true })
    return false
  }
}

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
  if (!(await mayCreateChange(confirm, repoPath, branch))) return
  return RemoteService.CreateChangeLink(repoPath, branch)
    .then((link) => (link ? PlatformService.OpenWebPage(link) : undefined))
    .catch(ignoreDecorativeFailure)
}
