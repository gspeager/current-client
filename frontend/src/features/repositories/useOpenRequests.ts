import { useEffect } from 'react'
import { useEventCallback } from 'usehooks-ts'
import { Events } from '@wailsio/runtime'
import { RepositoryService, type OpenRequestInfo } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { useDialogs } from '../../lib/useDialogs'

const OPEN_REQUESTED_EVENT = 'repo:open-requested'

interface OpenTarget {
  restored: boolean
  openFromOutside: (path: string) => Promise<string>
}

// Repositories asked for from outside the app: a path argument, a command, a
// link or the file manager. onOpened gets a command's view once its repository
// is open, with the path it opened as.
export function useOpenRequests(repo: OpenTarget, onOpened: (request: OpenRequestInfo) => void) {
  const { confirm } = useDialogs()
  const openFromOutside = useEventCallback(async (request: OpenRequestInfo) => {
    const path = await repo.openFromOutside(request.path)
    if (request.view) onOpened({ ...request, path })
  })

  useEffect(() => {
    if (!repo.restored) return
    // A dialog, since a repository may already be open, hiding the switcher's error line.
    const report = (message: string) =>
      confirm({ title: 'Could not open', message, confirmLabel: 'OK', noCancel: true })
    // One at a time, so a slow first command doesn't end up over a later one.
    let taking: Promise<OpenRequestInfo[]> = Promise.resolve([])
    const handle = async () => {
      taking = taking.then(() => RepositoryService.TakeOpenRequests()).catch(() => [])
      const requests = await taking
      for (const request of requests) {
        if (request.problem) {
          await report(request.problem)
          continue
        }
        const allowed =
          !request.confirm ||
          (await confirm({
            title: 'Open repository from a link',
            message: `A link asks to open ${request.path}. Git runs in a repository once it's open, and a repository's settings can run programs. Only open one that's trusted.`,
            confirmLabel: 'Open',
          }))
        if (allowed) await openFromOutside(request).catch((err: unknown) => report(errorMessage(err)))
      }
    }
    void handle()
    return Events.On(OPEN_REQUESTED_EVENT, () => void handle())
  }, [repo.restored, confirm, openFromOutside])
}
