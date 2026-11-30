import { useMemo, useState, type ComponentProps } from 'react'
import {
  BranchService,
  ReadThroughInfo,
  ReadThroughRequest,
  ReadThroughService,
  WorktreeService,
} from '@current-client-bindings/app'
import { ModalInPlace } from '../../components/chrome/Modal'
import LoadingLine from '../../components/chrome/LoadingLine'
import SegmentedControl from '../../components/controls/SegmentedControl'
import RefSelect, { useRefGroups } from '../../components/git/RefSelect'
import { baseName } from '../../lib/paths'
import type { ReadThroughOpening } from '../../lib/readThrough'
import { useAsyncData } from '../../lib/useAsyncData'
import ConflictGridDialog from '../branches/ConflictGridDialog'
import ExploreView from '../explore/ExploreView'
import ReadThroughSheet from '../read-through/ReadThroughSheet'
import WorktreeBoard from '../worktrees/WorktreeBoard'
import CompareSummary from './CompareSummary'
import './CompareView.scss'

export type CompareTabView = 'summary' | 'files' | 'map' | 'structure' | 'worktrees' | 'conflicts'

// The whole branch, its commits only, or only what isn't committed yet.
export type CompareScope = 'branch' | 'committed' | 'uncommitted'

// What a Read through somewhere else asked for, with a count so asking again for
// the same change opens it again.
export interface CompareRequest {
  // Absent to keep what's compared and only change the view.
  opening?: ReadThroughOpening
  view: CompareTabView
  count: number
}

interface CompareViewProps {
  repoPath: string
  // Hidden, it reads nothing.
  active: boolean
  currentBranch: string | null
  repoVersion: number
  // Changes with uncommitted edits as well.
  workingVersion: unknown
  conventional: boolean
  request: CompareRequest | null
  onOpenWorkingFile: (path: string) => void
  onNotesChanged: () => void
  board: Omit<ComponentProps<typeof WorktreeBoard>, 'repoPath' | 'onClose'>
}

const VIEWS: { value: CompareTabView; label: string }[] = [
  { value: 'summary', label: 'Summary' },
  { value: 'files', label: 'Files' },
  { value: 'map', label: 'Map' },
  { value: 'structure', label: 'Structure' },
  { value: 'worktrees', label: 'Worktrees' },
  { value: 'conflicts', label: 'Conflicts' },
]

const SCOPES: { value: CompareScope; label: string }[] = [
  { value: 'branch', label: 'Branch' },
  { value: 'committed', label: 'Committed' },
  { value: 'uncommitted', label: 'Uncommitted' },
]

const valueOf = (head: ReadThroughOpening) => (head.path ? `worktree:${head.path}` : (head.ref ?? ''))

// A branch or worktree against a target, and every view of where it stands.
function CompareView({
  repoPath,
  active,
  currentBranch,
  repoVersion,
  workingVersion,
  conventional,
  request,
  onOpenWorkingFile,
  onNotesChanged,
  board,
}: CompareViewProps) {
  const [chosen, setChosen] = useState<ReadThroughOpening | null>(null)
  const [target, setTarget] = useState('')
  const [view, setView] = useState<CompareTabView>('summary')
  const [chosenScope, setScope] = useState<CompareScope>('branch')
  const [at, setAt] = useState<ReadThroughOpening['at']>(undefined)
  // A request from elsewhere takes over until something is chosen here again.
  const [handled, setHandled] = useState(0)
  if (request && request.count !== handled) {
    setHandled(request.count)
    setView(request.view)
    const { opening } = request
    if (opening) {
      setChosen({ ref: opening.ref, path: opening.path, name: opening.name })
      setTarget(opening.target ?? '')
      setAt(opening.at)
      setScope(opening.uncommitted === false ? 'committed' : 'branch')
    }
  }
  const head: ReadThroughOpening = chosen ?? (currentBranch ? { ref: `refs/heads/${currentBranch}` } : {})

  const { data: branches } = useAsyncData(() => BranchService.ListLocal(repoPath), [repoPath], {
    refreshKey: repoVersion,
  })
  const { data: worktrees } = useAsyncData(() => WorktreeService.List(repoPath), [repoPath], {
    refreshKey: repoVersion,
  })
  const refGroups = useRefGroups(repoPath)
  // Against its own last commit, what's compared is only what isn't committed yet.
  const lastCommit = head.ref ?? (worktrees ?? []).find((w) => w.path === head.path)?.head ?? ''
  const { data: checkedOut } = useAsyncData(
    () =>
      active && (head.ref || head.path)
        ? ReadThroughService.Progress(
            repoPath,
            new ReadThroughRequest({ ref: head.ref, path: head.path, target: lastCommit, uncommitted: true }),
          ).catch(() => null)
        : null,
    [repoPath, active, head.ref, head.path, lastCommit],
    { refreshKey: workingVersion, keepData: true },
  )
  // Only where the branch is checked out has it anything uncommitted.
  const scope = checkedOut?.checkedOut ? chosenScope : 'branch'
  const against = scope === 'uncommitted' ? lastCommit : target
  const withUncommitted = scope !== 'committed'
  const { data: info, error } = useAsyncData(
    () =>
      active && (head.ref || head.path)
        ? ReadThroughService.Open(
            repoPath,
            new ReadThroughRequest({ ref: head.ref, path: head.path, target: against, uncommitted: withUncommitted }),
          )
        : null,
    [repoPath, active, head.ref, head.path, against, withUncommitted],
    { refreshKey: workingVersion },
  )
  const range = useMemo(() => info && new ReadThroughInfo({ ...info, files: [] }), [info])
  const { data: standing } = useAsyncData(() => (range?.base ? ReadThroughService.Standing(range) : null), [range], {
    keepData: true,
  })
  const branch = info?.key.startsWith('refs/heads/') ? info.key.slice('refs/heads/'.length) : null
  const here = !!currentBranch && head.ref === `refs/heads/${currentBranch}`
  const comparison = useMemo(
    () =>
      scope === 'uncommitted'
        ? here
          ? { kind: 'working', ref: '' }
          : null
        : branch && info?.target
          ? { kind: 'branch', ref: branch, target: info.target }
          : null,
    [scope, here, branch, info?.target],
  )

  const pick = (value: string) => {
    const worktree = /^worktree:(.*)$/s.exec(value)
    setChosen(worktree ? { path: worktree[1] } : { ref: value })
    setAt(undefined)
    setScope('branch')
  }
  const showUncommitted = () => {
    setScope('uncommitted')
    setView('files')
  }
  // Worktrees on no branch, which the branch list doesn't hold.
  const detached = (worktrees ?? []).filter((w) => !w.branch && !w.bare)

  return (
    <div className="compare-view">
      <h2 className="visually-hidden">Compare</h2>
      <div className="compare-toolbar">
        <select
          className="compare-select"
          aria-label="Branch"
          value={valueOf(head)}
          onChange={(e) => pick(e.target.value)}
        >
          {!head.ref && !head.path && <option value="">Choose a branch</option>}
          {(branches ?? []).map((b) => (
            <option key={b.name} value={`refs/heads/${b.name}`}>
              {b.name}
              {(worktrees ?? []).some((w) => w.branch === b.name && !w.main) ? ' · worktree' : ''}
            </option>
          ))}
          {detached.map((w) => (
            <option key={w.path} value={`worktree:${w.path}`}>
              {baseName(w.path)} · detached
            </option>
          ))}
          {head.path && !detached.some((w) => w.path === head.path) && (
            <option value={valueOf(head)}>{info?.name ?? baseName(head.path)}</option>
          )}
        </select>
        {checkedOut?.checkedOut && <SegmentedControl value={scope} onChange={setScope} options={SCOPES} />}
        {scope === 'uncommitted' ? (
          <span className="compare-against">since the last commit</span>
        ) : (
          <>
            <span className="compare-against">against</span>
            <RefSelect
              groups={refGroups}
              value={info?.target ?? target}
              onChange={setTarget}
              label="Compare with"
              extraOptions={info?.target ? [] : [{ value: '', label: 'Choose a branch' }]}
            />
          </>
        )}
        {standing && scope !== 'uncommitted' && (
          <span className="compare-standing" title={`Commits ahead of and behind ${info?.target}`}>
            ↑{standing.ahead} ↓{standing.behind}
          </span>
        )}
        <SegmentedControl value={view} onChange={setView} options={VIEWS} />
      </div>

      <div className="compare-body">
        {view === 'summary' &&
          (error ? (
            <p className="compare-message compare-error">{error}</p>
          ) : !info ? (
            <LoadingLine className="compare-message">Reading the change…</LoadingLine>
          ) : !info.target ? (
            <p className="compare-message">Choose a branch to compare with.</p>
          ) : info.files.length === 0 ? (
            <p className="compare-message">
              {scope === 'uncommitted' ? 'Nothing uncommitted.' : `No changes against ${info.target}.`}
            </p>
          ) : (
            <CompareSummary
              repoPath={repoPath}
              info={info}
              scope={scope}
              standing={standing}
              uncommitted={scope === 'branch' && checkedOut ? checkedOut.files : 0}
              onView={setView}
              onUncommitted={showUncommitted}
            />
          ))}
        <ModalInPlace.Provider value>
          {view === 'files' && (head.ref || head.path) && (
            <ReadThroughSheet
              key={`${valueOf(head)}:${scope}:${against}:${at?.path ?? ''}`}
              repoPath={repoPath}
              opening={{ ...head, target: against, uncommitted: withUncommitted, at }}
              refreshKey={workingVersion}
              onNotesChanged={onNotesChanged}
              onClose={() => setView('summary')}
            />
          )}
          {view === 'worktrees' && <WorktreeBoard repoPath={repoPath} {...board} onClose={() => setView('summary')} />}
          {view === 'conflicts' && (
            <ConflictGridDialog repoPath={repoPath} refreshKey={repoVersion} onClose={() => setView('summary')} />
          )}
        </ModalInPlace.Provider>
        {(view === 'map' || view === 'structure') &&
          (comparison ? (
            <ExploreView
              key={view}
              repoPath={repoPath}
              currentBranch={currentBranch}
              repoVersion={repoVersion}
              workingVersion={workingVersion}
              conventional={conventional}
              onOpenWorkingFile={onOpenWorkingFile}
              fixed={{ view: view === 'map' ? 'changes' : 'structure', comparison }}
            />
          ) : (
            <p className="compare-message">
              {scope === 'uncommitted'
                ? 'The map and structure of uncommitted work are for the branch checked out here.'
                : info && !branch
                  ? 'The map and structure need a branch.'
                  : 'Choose a branch to compare with.'}
            </p>
          ))}
      </div>
    </div>
  )
}

export default CompareView
