import { useState } from 'react'
import { StashService, StatusService, type FileStatus } from '@current-client-bindings/app'
import { useDialogs } from '../../lib/useDialogs'
import { useAction } from '../../lib/useAction'

export interface MovedFile {
  path: string
  // Where its row lands.
  section: 'staged' | 'unstaged'
}

// onStashed refreshes what a new stash changes beyond the working tree, such as the Stash panel.
export function useWorkingTreeActions(repoPath: string, loadStatus: () => void, onStashed?: () => void) {
  const { confirm } = useDialogs()
  const { error: actionError, setError: setActionError, fail } = useAction()

  // What the last action staged or unstaged, if it was one file. A new object each time.
  const [moved, setMoved] = useState<MovedFile | null>(null)

  const run = (action: Promise<unknown>, move: MovedFile | null = null) => {
    setActionError(null)
    action
      .then(() => {
        setMoved(move)
        loadStatus()
      })
      .catch((err: unknown) => {
        fail(err)
        // Part of it can be done.
        loadStatus()
      })
  }

  const discardFile = async (f: FileStatus) => {
    const untracked = f.indexStatus === '?'
    const folder = f.path.endsWith('/')
    const confirmed = await confirm({
      title: untracked ? (folder ? 'Delete folder' : 'Delete file') : 'Discard changes',
      message: untracked
        ? `Delete ${f.path}${folder ? ' and everything in it' : ''}? A snapshot goes to Recover first.`
        : `Discard changes to ${f.path}? A snapshot goes to Recover first.`,
      confirmLabel: untracked ? 'Delete' : 'Discard',
      destructive: true,
    })
    if (confirmed) run(StatusService.DiscardFile(repoPath, f.path))
  }

  const discardPaths = async (paths: string[]) => {
    const confirmed = await confirm({
      title: 'Discard changes',
      message: `Discard changes to ${paths.length} files? A snapshot goes to Recover first.`,
      confirmLabel: 'Discard',
      destructive: true,
    })
    if (confirmed) run(StatusService.DiscardFiles(repoPath, paths))
  }

  return {
    actionError,
    moved,
    run: (action: Promise<unknown>) => run(action),
    stage: (f: FileStatus) => run(StatusService.StageFile(repoPath, f.path), { path: f.path, section: 'staged' }),
    unstage: (f: FileStatus) => run(StatusService.UnstageFile(repoPath, f.path), { path: f.path, section: 'unstaged' }),
    stagePaths: (paths: string[]) => run(StatusService.StageFiles(repoPath, paths)),
    unstagePaths: (paths: string[]) => run(StatusService.UnstageFiles(repoPath, paths)),
    ignoreFile: (f: FileStatus) => run(StatusService.AddFileToGitignore(repoPath, f.path)),
    addToGitignore: (pattern: string) => run(StatusService.AddToGitignore(repoPath, pattern)),
    discardFile,
    discardPaths,
    // Untracked files are only stashed with -u, even when named.
    stashFiles: (files: FileStatus[]) =>
      run(
        StashService.StashSave(repoPath, {
          message: '',
          includeUntracked: files.some((f) => f.worktreeStatus === '?'),
          keepIndex: false,
          paths: files.map((f) => f.path),
        }).then(() => onStashed?.()),
      ),
  }
}

export type WorkingTreeActions = ReturnType<typeof useWorkingTreeActions>
