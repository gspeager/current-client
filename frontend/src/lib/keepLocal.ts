import { BranchService } from '@current-client-bindings/app'
import { cancellation, type Cancellable } from './cancellableOperation'
import { messageOf } from './errors'
import type { Dialogs } from './useDialogs'

export const KEPT_LOCAL = "Kept local: Current Client doesn't push it. git push in a terminal still does."

// 'push' is a plain push, 'branches' the named ones, 'stack' the one with that root,
// 'tags' the named ones or, for '', all.
type Kind = 'push' | 'branches' | 'stack' | 'tags'

// Runs a push with the marks off, and puts them back if it fails or is cancelled.
export type AllowPush = <T>(push: () => Cancellable<T>) => Cancellable<T>

// Offers to allow pushing the branches kept local that something would publish.
// Resolves with null to stop. Go refuses again, so a failed check says nothing here.
export async function allowKeptLocal(
  confirm: Dialogs['confirm'],
  repoPath: string,
  kind: Kind,
  names: string[] = [],
  remote = '',
): Promise<AllowPush | null> {
  const held = await BranchService.KeptLocalIn(repoPath, kind, remote, names).catch(() => [])
  if (!held?.length) return (push) => push()
  const list = held.join(', ')
  const one = held.length === 1
  const confirmed = await confirm({
    title: 'Kept local',
    message: [
      kind === 'tags' && `This would publish commits that only ${list} ${one ? 'has' : 'have'}.`,
      `${list} ${one ? 'is' : 'are'} kept local, so nothing is sent.`,
      `Allow pushing to take off the ${one ? 'mark' : 'marks'} and carry on.`,
    ]
      .filter(Boolean)
      .join(' '),
    confirmLabel: 'Allow pushing',
  })
  if (!confirmed) return null
  return (push) => {
    const off: string[] = []
    const takeOff = async () => {
      for (const name of held) {
        await BranchService.SetKeepLocal(repoPath, name, false)
        off.push(name)
      }
    }
    const putBack = async () => {
      const left: string[] = []
      for (const name of off) await BranchService.SetKeepLocal(repoPath, name, true).catch(() => left.push(name))
      return left
    }
    let cancelled = false
    // Held in an object, since a promise of a promise is only its result.
    const started = takeOff().then(() => {
      if (cancelled) throw cancellation()
      return { sending: push() }
    })
    const sent = started
      .then(({ sending }) => sending)
      .catch(async (err: unknown) => {
        const left = await putBack()
        if (left.length) {
          const message = `Could not keep ${left.join(', ')} local again. ${messageOf(err)}`
          // With what Git printed.
          throw Object.assign(new Error(message), { cause: (err as { cause?: unknown }).cause })
        }
        throw err
      })
    return Object.assign(sent, {
      cancel: () => {
        cancelled = true
        return started.then(
          ({ sending }) => sending.cancel(),
          () => {},
        )
      },
    })
  }
}
