import { useRef } from 'react'
import { BranchService, RemoteService, type PushResult } from '@current-client-bindings/app'
import { useCancellableOperation } from '../../lib/cancellableOperation'
import type { ActionResult } from '../../lib/actionResult'
import { errorMessage } from '../../lib/errors'
import { allowKeptLocal } from '../../lib/keepLocal'
import { protectionFor } from '../../lib/protection'
import { primaryRemoteName } from '../../lib/remotes'
import { useDialogs } from '../../lib/useDialogs'
import { confirmPush, type PushKind, type PushPreviewLinks, type PushPreviewOptions } from './PushPreviewDialog'

const NO_UPSTREAM = 'This branch has no upstream configured.'
// Matches core/gitexec's divergedMessage.
export const DIVERGED = 'This branch and its upstream have diverged. Choose Pull (merge) or Pull (rebase).'

export function useRemoteSync(
  repoPath: string | null,
  onSynced: () => void,
  onPushed?: (result: PushResult) => void,
  // After every kind of push, including a force-push, which has no report.
  afterPush?: () => void,
  onResult?: (result: ActionResult) => void,
  links?: PushPreviewLinks,
) {
  // then, when given, replaces onPushed so the caller can carry on (the
  // sidebar opens the create form).
  const pushed = (result: PushResult, then?: (result: PushResult) => void) => {
    onSynced()
    if (!then) onPushed?.(result)
    afterPush?.()
    onResult?.({ text: `Pushed ${result.branch} to ${result.upstream}` })
    then?.(result)
  }
  const pulled = () => {
    onSynced()
    onResult?.({ text: 'Pulled', undoable: true })
  }
  const { confirm, show } = useDialogs()
  // A second click while the first preview is read pushes nothing more.
  const previewing = useRef(false)
  const preview = async (path: string, kind: PushKind, remote: string, branch: string, options: PushPreviewOptions) => {
    if (previewing.current) return null
    previewing.current = true
    try {
      return await confirmPush(show, path, kind, remote, branch, options)
    } finally {
      previewing.current = false
    }
  }
  const pullOp = useCancellableOperation(repoPath ?? '')
  const pushOp = useCancellableOperation(repoPath ?? '')

  const pullWith = (pullRepo: typeof RemoteService.Pull) => () => {
    if (!repoPath) return
    pullOp.run((auth) => pullRepo(repoPath, auth), pulled)
  }

  const pushSettingUpstream = async (
    path: string,
    then?: (result: PushResult) => void,
    allowed?: () => Promise<void>,
  ) => {
    try {
      const [status, remoteName] = await Promise.all([BranchService.CurrentBranchStatus(path), primaryRemoteName(path)])
      const allow = allowed ?? (await allowKeptLocal(confirm, path, 'branches', [status.current]))
      if (!allow) return
      const protection = await protectionFor(path, `${remoteName}/${status.current}`, 'push')
      const confirmed = await preview(path, 'set-upstream', remoteName, status.current, {
        title: 'Push and set upstream',
        confirmLabel: 'Push',
        notice: protection || undefined,
        ...links,
      })
      if (!confirmed) return
      await allow()
      await pushOp.run(
        (auth) => RemoteService.PushSetUpstream(path, remoteName, status.current, auth),
        (result) => pushed(result, then),
      )
    } catch (err: unknown) {
      pushOp.setError(errorMessage(err))
    }
  }

  // A branch the host protects is named in the preview; the host still decides.
  const push = async () => {
    if (!repoPath) return
    pushOp.setError(null)
    let allow: (() => Promise<void>) | null = null
    try {
      allow = await allowKeptLocal(confirm, repoPath, 'push')
      if (!allow) return
      const protection = await protectionFor(repoPath, '', 'push')
      const confirmed = await preview(repoPath, 'push', '', '', {
        title: protection ? 'Push to a protected branch' : 'Push',
        confirmLabel: protection ? 'Push anyway' : 'Push',
        notice: protection || undefined,
        ...links,
      })
      if (!confirmed) return
      await allow()
    } catch (err: unknown) {
      if (errorMessage(err) === NO_UPSTREAM) void pushSettingUpstream(repoPath, undefined, allow ?? undefined)
      else pushOp.setError(errorMessage(err))
      return
    }
    void pushOp.run(
      (auth) => RemoteService.Push(repoPath, auth),
      pushed,
      (message) => {
        if (message !== NO_UPSTREAM) return false
        void pushSettingUpstream(repoPath)
        return true
      },
    )
  }

  const forcePush = async () => {
    if (!repoPath) return
    pushOp.setError(null)
    try {
      const status = await BranchService.CurrentBranchStatus(repoPath)
      if (!status.upstream) {
        pushOp.setError('No upstream configured to force-push to.')
        return
      }
      const allow = await allowKeptLocal(confirm, repoPath, 'branches', [status.current])
      if (!allow) return
      const protection = await protectionFor(repoPath, status.upstream, 'force-push')
      const previewed = await preview(repoPath, 'force', '', '', {
        title: 'Force-push',
        confirmLabel: 'Force-push',
        destructive: true,
        ...links,
        notice: [
          'This rewrites remote history and can discard commits other people have pushed. What it overwrites, as of the last fetch, stays in Recover.',
          protection,
        ]
          .filter(Boolean)
          .join(' '),
      })
      if (!previewed) return
      await allow()
      void pushOp.run(
        (auth) => RemoteService.ForcePush(repoPath, previewed.remoteTip, auth),
        () => {
          onSynced()
          afterPush?.()
          onResult?.({ text: `Force-pushed to ${status.upstream}` })
        },
      )
    } catch (err: unknown) {
      pushOp.setError(errorMessage(err))
    }
  }

  const pushTags = async () => {
    if (!repoPath) return
    try {
      const remote = await primaryRemoteName(repoPath)
      const allow = await allowKeptLocal(confirm, repoPath, 'tags', [''], remote)
      if (!allow) return
      const confirmed = await preview(repoPath, 'tags', remote, '', {
        title: 'Push tags',
        confirmLabel: 'Push tags',
        ...links,
        // Tidy up works on the current branch; tags can point anywhere.
        onTidyUp: undefined,
      })
      if (!confirmed) return
      await allow()
      await pushOp.run(
        (auth) => RemoteService.PushTags(repoPath, remote, auth),
        () => {
          onSynced()
          onResult?.({ text: `Pushed tags to ${remote}` })
        },
      )
    } catch (err: unknown) {
      pushOp.setError(errorMessage(err))
    }
  }

  return {
    pull: pullWith(RemoteService.Pull),
    pullMerge: pullWith(RemoteService.PullMerge),
    pullRebase: pullWith(RemoteService.PullRebase),
    push,
    forcePush,
    pushTags,
    pushSetUpstream: (then?: (result: PushResult) => void) =>
      repoPath ? pushSettingUpstream(repoPath, then) : Promise.resolve(),
    pullOp,
    pushOp,
  }
}
