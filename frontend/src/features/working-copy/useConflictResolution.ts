import { ConflictService, PlatformService, StatusService, type FileStatus } from '@current-client-bindings/app'
import type { ContextMenuItem } from '../../components/controls/ContextMenu'
import { useAsyncData } from '../../lib/useAsyncData'
import { plural } from '../../lib/plural'
import { useDialogs } from '../../lib/useDialogs'
import {
  conflictDraft,
  conflictsLeft,
  hasMarkersLeft,
  saveConflictDraft,
  setConflictDraft,
  unsavedDraft,
} from '../conflicts/drafts'

type Side = 'ours' | 'theirs'

// Each side's half of the status: the index letter for ours, the working
// tree's for theirs. D means that side deleted the file; when only the other
// side added it (AU, UA), this side never had it.
function withoutFile(f: FileStatus, side: Side): 'deleted' | 'absent' | null {
  const [mine, other] = side === 'ours' ? [f.indexStatus, f.worktreeStatus] : [f.worktreeStatus, f.indexStatus]
  if (mine === 'D') return 'deleted'
  if (mine === 'U' && other === 'A') return 'absent'
  return null
}

// Sides are named by branch: during a rebase Git's "ours" is the branch being
// rebased onto, which reads backwards.
export function useConflictResolution(repoPath: string, active: boolean, run: (action: Promise<unknown>) => void) {
  const { confirm } = useDialogs()
  const { data: sides } = useAsyncData(
    () => (active ? ConflictService.GetConflictSides(repoPath) : null),
    [repoPath, active],
  )
  const name = (side: Side) => sides?.[side] ?? side

  const keepLabel = (f: FileStatus, side: Side) => {
    const without = withoutFile(f, side)
    if (without === 'deleted') return `Keep it deleted, as in ${name(side)}`
    if (without === 'absent') return `Remove it, as in ${name(side)}`
    return `Use ${name(side)} for the whole file`
  }

  const keep = async (f: FileStatus, side: Side) => {
    const other = side === 'ours' ? 'theirs' : 'ours'
    const confirmed = await confirm({
      title: keepLabel(f, side),
      message: [
        `Resolve ${f.path} this way? Changes to it from ${name(other)} are discarded.`,
        unsavedDraft(repoPath, f.path) && 'So is what was chosen and typed for it here.',
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: 'Resolve',
      destructive: true,
    })
    if (confirmed) {
      run(ConflictService.KeepSide(repoPath, f.path, side).then(() => setConflictDraft(repoPath, f.path, null)))
    }
  }

  const openInEditor = (f: FileStatus) =>
    run(
      ConflictService.ConflictMarkerLine(repoPath, f.path).then((line) =>
        PlatformService.OpenFileInEditor(repoPath, f.path, Math.max(line, 1)),
      ),
    )

  // Says what is still in the file, or null when it's settled.
  const leftIn = async (path: string) => {
    const read =
      unsavedDraft(repoPath, path) ??
      (await ConflictService.GetConflictFile(repoPath, path).then(
        (file) => ({ file, choices: {} }),
        () => null,
      ))
    if (read && !read.file.whole) {
      const left = conflictsLeft(read)
      if (left > 0) return plural(left, 'conflict')
      return hasMarkersLeft(read) ? 'lines that look like conflict markers' : null
    }
    const line = await ConflictService.ConflictMarkerLine(repoPath, path).catch(() => 0)
    return line > 0 ? `conflict markers, from line ${line}` : null
  }

  const markResolved = async (...files: FileStatus[]) => {
    const paths = files.map((f) => f.path)
    if (paths.some((path) => conflictDraft(repoPath, path)?.saving)) return
    const left = await Promise.all(paths.map(leftIn))
    const unsettled = paths.flatMap((path, i) => (left[i] ? [`${path} still has ${left[i]}.`] : []))
    const drafted = paths.filter((path) => unsavedDraft(repoPath, path))
    if (unsettled.length > 0) {
      const confirmed = await confirm({
        title: 'Mark resolved',
        message: [
          ...unsettled,
          drafted.length > 0 && 'What was chosen so far is saved.',
          `Mark ${paths.length === 1 ? 'it' : `all ${paths.length} files`} resolved anyway?`,
        ]
          .filter(Boolean)
          .join(' '),
        confirmLabel: 'Mark resolved',
      })
      if (!confirmed) return
    }
    run(
      (async () => {
        const written: string[] = []
        try {
          for (const path of drafted) {
            await saveConflictDraft(repoPath, path)
            written.push(path)
            const draft = conflictDraft(repoPath, path)
            if (draft) setConflictDraft(repoPath, path, { ...draft, saving: 'written' })
          }
          await (paths.length === 1
            ? StatusService.StageFile(repoPath, paths[0])
            : StatusService.StageFiles(repoPath, paths))
        } catch (err) {
          // Still to resolve, from what's now in the file.
          written.forEach((path) => setConflictDraft(repoPath, path, null))
          throw err
        }
      })(),
    )
  }

  const menuItems = (f: FileStatus): ContextMenuItem[] => [
    { label: 'Mark resolved', onClick: () => void markResolved(f) },
    { label: keepLabel(f, 'ours'), onClick: () => void keep(f, 'ours') },
    { label: keepLabel(f, 'theirs'), onClick: () => void keep(f, 'theirs') },
    { label: 'Open in editor', onClick: () => openInEditor(f) },
  ]

  return { name, keepLabel, keep, openInEditor, markResolved, menuItems }
}

export type ConflictResolution = ReturnType<typeof useConflictResolution>
