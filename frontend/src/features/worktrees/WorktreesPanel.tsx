import { useState } from 'react'
import { useSidebarCommand } from '../../lib/sidebarCommands'
import { BookOpen, Check, Columns3, FolderGit2, FolderOpen, Plus, X } from 'lucide-react'
import { RowActionButtons, useRowMenu, type RowAction } from '../../components/controls/RowActions'
import {
  BranchService,
  RepositoryService,
  TaskService,
  WorktreeService,
  type CopyChoice,
  type TaskInfo,
  type WorktreeCopyInfo,
  type WorktreeInfo,
} from '@current-client-bindings/app'
import PathText from '../../components/git/PathText'
import { toBranchName } from '../../lib/branchName'
import { errorMessage } from '../../lib/errors'
import { baseName, joinPath } from '../../lib/paths'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import { useOpenReadThrough } from '../../lib/readThrough'
import SidebarSection from '../../components/chrome/SidebarSection'
import type { SidebarSections } from '../../lib/useSidebarSections'
import { plural } from '../../lib/plural'
import { shortSha } from '../../lib/text'
import { useAction } from '../../lib/useAction'
import CopyFiles from './CopyFiles'
import CopyNotes from './CopyNotes'
import type { useTasks } from '../tasks/useTasks'
import SetupNote from './SetupNote'
import './WorktreesPanel.scss'

const NEW_BRANCH = ''

// What was last added, and what became of its files.
export interface AddedWorktree {
  folder: string
  copy: WorktreeCopyInfo
  // The task chosen to run in it.
  setup?: TaskInfo
}

interface WorktreesPanelProps {
  repoPath: string
  // Kept by the app, since a long copy can finish with another repository open.
  added: AddedWorktree | null
  onAdded: (added: AddedWorktree | null) => void
  refreshKey?: unknown
  sections: SidebarSections
  onOpenRepository: (path: string) => void
  onWorktreesChanged?: () => void
  onOpenBoard: () => void
  // Left out where local commands are off.
  tasks?: Pick<ReturnType<typeof useTasks>, 'list' | 'reload' | 'run' | 'stop' | 'runOf' | 'errorOf' | 'forget'>
}

function parentFolder(path: string): string {
  return path.replace(/[\\/]+[^\\/]+[\\/]*$/, '')
}

function WorktreesPanel({
  repoPath,
  added,
  onAdded,
  refreshKey,
  sections,
  onOpenRepository,
  onWorktreesChanged,
  onOpenBoard,
  tasks,
}: WorktreesPanelProps) {
  const {
    data: worktrees,
    error: loadError,
    reload,
  } = useAsyncData(() => WorktreeService.List(repoPath), [repoPath], { refreshKey })
  const { data: branches } = useAsyncData(() => BranchService.ListLocal(repoPath), [repoPath], { refreshKey })
  const { confirm } = useDialogs()
  const { error: actionError, setError: setActionError, fail, run, running } = useAction()
  const [showNew, setShowNew] = useState(false)
  useSidebarCommand('new-worktree', () => setShowNew(true))
  const [existingBranch, setExistingBranch] = useState(NEW_BRANCH)
  const [newBranchName, setNewBranchName] = useState('')
  const [parent, setParent] = useState<string | null>(null)
  const { data: ignored, error: ignoredError } = useAsyncData(
    () => (showNew ? WorktreeService.CopyChoices(repoPath) : null),
    [repoPath, showNew],
  )
  const [picked, setPicked] = useState<{ from: CopyChoice[]; choices: CopyChoice[] } | null>(null)
  const choices = picked && picked.from === ignored ? picked.choices : ignored
  // Kept here, so what was picked is what runs even if it couldn't be remembered.
  const [pickedSetup, setPickedSetup] = useState<string | null>(null)
  const setup = tasks?.list?.tasks.find((task) => task.id === (pickedSetup ?? tasks.list?.setup))
  const rowMenu = useRowMenu()
  const readThrough = useOpenReadThrough()
  const error = loadError ?? actionError

  const main = worktrees?.find((w) => w.main)
  const branch = existingBranch || toBranchName(newBranchName)
  // Next to the main worktree by default, named after the repository and branch.
  const folder =
    main && branch
      ? joinPath(parent ?? parentFolder(main.path), `${baseName(main.path)}-${branch.replace(/\//g, '-')}`)
      : ''
  const freeBranches = branches?.filter((b) => !b.worktreePath) ?? []

  const changed = () => {
    reload()
    onWorktreesChanged?.()
  }

  const chooseParent = () => {
    RepositoryService.PickDestinationFolder()
      .then((picked) => picked && setParent(picked))
      .catch(fail)
  }

  const setUp = async (incomplete: boolean) => {
    if (!tasks) return
    tasks.forget(folder)
    // First, as this is also what makes an older command one the new worktree has.
    if (setup || pickedSetup !== null) {
      await TaskService.SetSetup(repoPath, setup?.id ?? '').then(tasks.reload, fail)
    }
    // Without its files, the task could fail for want of them.
    if (setup && !incomplete) await tasks.run(setup, folder)
  }

  const add = () => {
    void run(() => WorktreeService.Add(repoPath, folder, branch, existingBranch === NEW_BRANCH, choices ?? [])).then(
      (copy) => {
        if (!copy) return
        onAdded({ folder, copy, setup })
        void setUp(copy.problem !== '')
        setShowNew(false)
        setExistingBranch(NEW_BRANCH)
        setNewBranchName('')
        setParent(null)
        changed()
      },
    )
  }

  const remove = async (w: WorktreeInfo, force = false) => {
    if (!force) {
      const confirmed = await confirm({
        title: 'Remove worktree',
        message: w.missing
          ? `Forget the worktree at ${w.path}? Its folder is already gone.`
          : `Remove the worktree at ${w.path}? Its folder is deleted; commits and branches stay in the repository.`,
        confirmLabel: 'Remove',
        destructive: true,
      })
      if (!confirmed) return
    }
    setActionError(null)
    WorktreeService.Remove(repoPath, w.path, force)
      .then(() => {
        if (baseName(w.path) === baseName(added?.folder ?? '')) onAdded(null)
        changed()
      })
      .catch(async (err: unknown) => {
        if (!force && errorMessage(err) === 'This worktree has changes.') {
          const confirmed = await confirm({
            title: 'Remove worktree',
            message: `${baseName(w.path)} has uncommitted changes, which will be lost. Remove it anyway?`,
            confirmLabel: 'Remove',
            destructive: true,
          })
          if (confirmed) void remove(w, true)
          return
        }
        fail(err)
      })
  }

  // Alone, this repository isn't listed. With others, the count is every row.
  const hasOthers = (worktrees?.length ?? 0) > 1
  const count = worktrees === null ? undefined : hasOthers ? worktrees.length : 0

  const worktreeActions = (w: WorktreeInfo): RowAction[] => [
    ...(!w.missing
      ? [
          {
            label: 'Read through',
            ariaLabel: `Read through worktree ${baseName(w.path)}`,
            icon: BookOpen,
            run: () => readThrough({ path: w.path }),
          },
        ]
      : []),
    ...(!w.current && !w.missing
      ? [
          {
            label: 'Open',
            ariaLabel: `Open worktree ${baseName(w.path)}`,
            icon: FolderOpen,
            run: () => onOpenRepository(w.path),
          },
        ]
      : []),
    ...(!w.main && !w.current && !w.locked
      ? [
          {
            label: 'Remove…',
            ariaLabel: `Remove worktree ${baseName(w.path)}`,
            icon: X,
            run: () => void remove(w),
            destructive: true,
          },
        ]
      : []),
  ]

  return (
    <div className="worktrees-panel">
      <SidebarSection
        label="Worktrees"
        count={count}
        open={sections.isOpen('worktrees', hasOthers)}
        onToggle={() => sections.toggle('worktrees', hasOthers)}
        actions={
          <>
            <button
              type="button"
              className="worktrees-panel-add"
              onClick={() => setShowNew((v) => !v)}
              aria-label="Add worktree"
              title="Add worktree"
            >
              <Plus size={18} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="worktrees-panel-add"
              onClick={onOpenBoard}
              aria-label="Worktree board"
              title="Worktree board"
            >
              <Columns3 size={18} strokeWidth={1.75} />
            </button>
          </>
        }
        onPinnedEscape={() => setShowNew(false)}
        pinned={
          showNew && (
            <div className="worktrees-panel-new">
              <select
                aria-label="Branch for the new worktree"
                value={existingBranch}
                onChange={(e) => setExistingBranch(e.target.value)}
              >
                <option value={NEW_BRANCH}>New branch</option>
                {freeBranches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
              {existingBranch === NEW_BRANCH && (
                <input
                  aria-label="New branch name"
                  placeholder="Branch name"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  autoFocus
                />
              )}
              {folder && (
                <p className="worktrees-panel-folder" title={folder}>
                  <PathText path={folder} className="worktrees-panel-folder-path" />
                  <button type="button" className="worktrees-panel-choose" onClick={chooseParent}>
                    Choose…
                  </button>
                </p>
              )}
              {ignored && choices && choices.length > 0 && (
                <CopyFiles choices={choices} onChange={(next) => setPicked({ from: ignored, choices: next })} />
              )}
              {!!tasks?.list?.tasks.length && (
                <select
                  aria-label="Setup task"
                  title="Runs in the new worktree once it's added"
                  value={setup?.id ?? ''}
                  onChange={(e) => setPickedSetup(e.target.value)}
                >
                  <option value="">No setup task</option>
                  {tasks.list.tasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      Then run {task.command}
                    </option>
                  ))}
                </select>
              )}
              {ignoredError && <p className="worktrees-panel-error">{ignoredError}</p>}
              <button
                type="button"
                className="worktrees-panel-create"
                onClick={add}
                disabled={!folder || running || (!ignored && !ignoredError)}
              >
                {running ? 'Adding…' : ignored || ignoredError ? 'Add worktree' : 'Reading ignored files…'}
              </button>
            </div>
          )
        }
      >
        {added && (
          <div role="status">
            <p className="worktrees-panel-created">
              <span>Added {baseName(added.folder)}</span>
              <button
                type="button"
                onClick={() => {
                  onAdded(null)
                  onOpenRepository(added.folder)
                }}
              >
                Open
              </button>
            </p>
            {added.copy.files > 0 && <p className="worktrees-panel-note">{plural(added.copy.files, 'file')} copied</p>}
            <CopyNotes copy={added.copy} />
            {added.setup && tasks && <SetupNote task={added.setup} path={added.folder} tasks={tasks} />}
          </div>
        )}
        {error && <p className="worktrees-panel-error">{error}</p>}
        {worktrees === null ? (
          <p className="worktrees-panel-hint">Loading worktrees…</p>
        ) : worktrees.length <= 1 ? (
          <p className="worktrees-panel-hint">No other worktrees.</p>
        ) : (
          <ul className="worktrees-panel-list">
            {worktrees.map((w) => (
              <li key={w.path} className="worktree-row" title={w.path} onContextMenu={rowMenu.open(worktreeActions(w))}>
                <FolderGit2 size={14} strokeWidth={1.5} className="worktree-row-icon" />
                <PathText path={baseName(w.path)} className="worktree-row-name" />
                {!(w.branch && baseName(w.path).endsWith(w.branch.replace(/\//g, '-'))) && (
                  <span className="worktree-row-branch">{w.branch || `detached ${shortSha(w.head)}`}</span>
                )}
                {w.current && (
                  <span className="worktree-row-badge" title="Open here">
                    <Check size={14} strokeWidth={2} aria-hidden="true" />
                    <span className="visually-hidden">current</span>
                  </span>
                )}
                {w.locked && <span className="worktree-row-badge">locked</span>}
                {w.missing && <span className="worktree-row-badge worktree-row-badge-missing">missing</span>}
                <RowActionButtons actions={worktreeActions(w)} className="worktree-row-actions" />
              </li>
            ))}
          </ul>
        )}
      </SidebarSection>
      {rowMenu.menu}
    </div>
  )
}

export default WorktreesPanel
